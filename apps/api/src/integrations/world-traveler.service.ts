import { Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { resolveCountryAlpha2 } from "@geostats/shared";
import { PrismaService } from "../common/prisma.service";

export const WORLD_TRAVELER_READ_SCOPE = "WORLD_TRAVELER_READ";
export const WORLD_TRAVELER_FEED_FORMAT = "geostats-world-traveler";
export const WORLD_TRAVELER_FEED_VERSION = 1;
const WORLD_TRAVELER_TOKEN_PREFIX = "gst";
const WORLD_TRAVELER_TOKEN_NAME = "World Traveler";

export interface WorldTravelerVisitedCountriesFeed {
  format: typeof WORLD_TRAVELER_FEED_FORMAT;
  version: typeof WORLD_TRAVELER_FEED_VERSION;
  revision: string;
  countries: string[];
  generatedAt: string;
}

export interface WorldTravelerTokenMeta {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export function computeVisitedCountriesRevision(countries: readonly string[]): string {
  const digest = createHash("sha256")
    .update(`v${WORLD_TRAVELER_FEED_VERSION}:${countries.join(",")}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  return `wt-v${WORLD_TRAVELER_FEED_VERSION}-${digest}`;
}

export function normalizeEtagToken(raw: string): string {
  return raw.trim().replace(/^W\//i, "").replace(/^"(.*)"$/, "$1").trim();
}

export function matchesRevision(
  currentRevision: string,
  ifNoneMatch: string | undefined,
  sinceRevision: string | undefined,
): boolean {
  if (sinceRevision && normalizeEtagToken(sinceRevision) === currentRevision) {
    return true;
  }
  if (!ifNoneMatch) {
    return false;
  }
  const candidates = ifNoneMatch.split(",").map(normalizeEtagToken).filter(Boolean);
  return candidates.includes("*") || candidates.includes(currentRevision);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function generateReadOnlyToken(): string {
  return `${WORLD_TRAVELER_TOKEN_PREFIX}_${randomBytes(32).toString("base64url")}`;
}

export function buildWorldTravelerDeepLink(feedUrl: string, token: string): string {
  const params = new URLSearchParams({ url: feedUrl, token });
  return `worldtraveler://sync/geostats?${params.toString()}`;
}

@Injectable()
export class WorldTravelerService {
  constructor(private readonly prisma: PrismaService) {}

  async getVisitedCountries(userId: string): Promise<{ countries: string[]; revision: string }> {
    // Group effective country names in PostgreSQL (honoring private UserCacheData metadata
    // when Cache.metadata_trusted is false) so 304 checks never load every find row.
    const rows = await this.prisma.$queryRaw<Array<{ country: string | null }>>`
      SELECT DISTINCT
        CASE
          WHEN c.metadata_trusted THEN c.country
          WHEN ucd.raw IS NULL THEN c.country
          WHEN ucd.raw ? 'geostatsMetadata' AND (ucd.raw->'geostatsMetadata') ? 'country' THEN
            NULLIF(BTRIM(COALESCE(
              ucd.raw->'geostatsMetadata'->'country'->>'text',
              ucd.raw->'geostatsMetadata'->>'country'
            )), '')
          ELSE COALESCE(
            NULLIF(BTRIM(COALESCE(
              ucd.raw->'groundspeak:cache'->'groundspeak:country'->>'text',
              ucd.raw->'groundspeak:cache'->>'groundspeak:country',
              ucd.raw->'groundspeak:cache'->'country'->>'text',
              ucd.raw->'groundspeak:cache'->>'country',
              ucd.raw->'cache'->'groundspeak:country'->>'text',
              ucd.raw->'cache'->>'groundspeak:country',
              ucd.raw->'cache'->'country'->>'text',
              ucd.raw->'cache'->>'country',
              ucd.raw->'extensions'->'groundspeak:cache'->'groundspeak:country'->>'text',
              ucd.raw->'extensions'->'groundspeak:cache'->>'groundspeak:country',
              ucd.raw->'extensions'->'groundspeak:cache'->'country'->>'text',
              ucd.raw->'extensions'->'groundspeak:cache'->>'country',
              ucd.raw->'extensions'->'cache'->'groundspeak:country'->>'text',
              ucd.raw->'extensions'->'cache'->>'groundspeak:country',
              ucd.raw->'extensions'->'cache'->'country'->>'text',
              ucd.raw->'extensions'->'cache'->>'country'
            )), ''),
            c.country
          )
        END AS country
      FROM finds f
      JOIN caches c ON c.id = f.cache_id
      LEFT JOIN user_cache_data ucd ON ucd.cache_id = c.id AND ucd.user_id = f.user_id
      WHERE f.user_id = ${userId}
    `;

    const codes = new Set<string>();
    for (const row of rows) {
      const alpha2 = resolveCountryAlpha2(row.country);
      if (alpha2) {
        codes.add(alpha2);
      }
    }

    const countries = [...codes].sort((a, b) => a.localeCompare(b));
    const revision = computeVisitedCountriesRevision(countries);
    return { countries, revision };
  }

  async getVisitedCountriesFeed(userId: string): Promise<WorldTravelerVisitedCountriesFeed> {
    const { countries, revision } = await this.getVisitedCountries(userId);
    return {
      format: WORLD_TRAVELER_FEED_FORMAT,
      version: WORLD_TRAVELER_FEED_VERSION,
      revision,
      countries,
      generatedAt: new Date().toISOString(),
    };
  }

  async getStatus(userId: string, baseUrl: string) {
    const [token, visited] = await Promise.all([
      this.prisma.collectorToken.findFirst({
        where: { userId, scope: WORLD_TRAVELER_READ_SCOPE },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          tokenPrefix: true,
          createdAt: true,
          lastUsedAt: true,
        },
      }),
      this.getVisitedCountries(userId),
    ]);

    return {
      connected: Boolean(token),
      feedUrl: `${baseUrl}/integrations/world-traveler/visited-countries`,
      token,
      countryCount: visited.countries.length,
      countries: visited.countries,
      revision: visited.revision,
    };
  }

  async rotateToken(userId: string, baseUrl: string) {
    const token = generateReadOnlyToken();
    const feedUrl = `${baseUrl}/integrations/world-traveler/visited-countries`;
    const lockKey = `${WORLD_TRAVELER_READ_SCOPE}:${userId}`;

    const created = await this.prisma.$transaction(async (tx) => {
      // Serialize concurrent rotations/revocations per user so an older token cannot survive.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      await tx.collectorToken.deleteMany({
        where: { userId, scope: WORLD_TRAVELER_READ_SCOPE },
      });
      return tx.collectorToken.create({
        data: {
          userId,
          name: WORLD_TRAVELER_TOKEN_NAME,
          scope: WORLD_TRAVELER_READ_SCOPE,
          tokenPrefix: token.slice(0, 12),
          tokenHash: hashToken(token),
          tokenCiphertext: null,
        },
        select: {
          id: true,
          name: true,
          tokenPrefix: true,
          createdAt: true,
          lastUsedAt: true,
        },
      });
    });

    return {
      token,
      feedUrl,
      deepLink: buildWorldTravelerDeepLink(feedUrl, token),
      tokenMeta: created,
    };
  }

  async revokeToken(userId: string) {
    const lockKey = `${WORLD_TRAVELER_READ_SCOPE}:${userId}`;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      await tx.collectorToken.deleteMany({
        where: { userId, scope: WORLD_TRAVELER_READ_SCOPE },
      });
    });
    return { ok: true };
  }
}
