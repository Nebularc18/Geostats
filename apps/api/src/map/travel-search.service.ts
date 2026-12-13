import { libraryData } from "./library-data";
import { routeScan } from "./route-scan";
import { personalCacheMetadata } from "@geostats/db";
import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { envOrDefault } from "../common/env";
import { PrismaService } from "../common/prisma.service";
import { StatsService } from "../stats/stats.service";
import {
  haversineKm,
  mergeTravelCandidates,
  type Coordinate,
  type TravelCandidate,
} from "./travel-recommendations";
import {
  placeSuggestionsFromPhoton,
  type PlaceSuggestion,
} from "./place-suggestions";

type Place = Coordinate & { label: string };
type RouteOptions = {
  compare?: boolean;
  via?: Place[];
  avoid?: Place[];
  exclude?: string[];
  locks?: string[];
};
type RouteResult = {
  coordinates: Coordinate[];
  distanceMeters: number;
  durationSeconds: number;
  originalCoordinateCount: number;
  coordinatesTruncated: boolean;
};
type GeographicBounds = {
  minimumLatitude: number;
  maximumLatitude: number;
  minimumLongitude?: number;
  maximumLongitude?: number;
};

const MAX_CACHE_POOL = 5000;
const MAX_RECOMMENDATIONS = 100;
const SEARCH_PAGE_SIZE = 1000;
const MAX_ROUTE_POINTS = 2000;
const geocodeCache = new Map<string, Place>();
const suggestionCache = new Map<string, PlaceSuggestion[]>();
let geocodeQueue: Promise<void> = Promise.resolve();
let lastGeocodeStartedAt = 0;
let suggestionQueue: Promise<void> = Promise.resolve();
let lastSuggestionStartedAt = 0;

function publicHeaders() {
  const webOrigin = envOrDefault("WEB_ORIGIN", "http://localhost:3000");
  return {
    "User-Agent": "Geostats/0.1 (travel planner)",
    Referer: webOrigin,
    Accept: "application/json",
  };
}

export function travelSearchBounds(
  coordinates: Coordinate[],
  paddingKm: number,
): GeographicBounds {
  let south = 90,
    north = -90,
    west = 180,
    east = -180;
  for (const p of coordinates) {
    south = Math.min(south, p.latitude);
    north = Math.max(north, p.latitude);
    west = Math.min(west, p.longitude);
    east = Math.max(east, p.longitude);
  }
  const minimumLatitude = Math.max(-90, south - paddingKm / 110.574);
  const maximumLatitude = Math.min(90, north + paddingKm / 110.574);
  const furthestLatitude = Math.max(
    Math.abs(minimumLatitude),
    Math.abs(maximumLatitude),
  );
  const longitudeKm = 111.32 * Math.cos((furthestLatitude * Math.PI) / 180);
  const longitudePadding = longitudeKm > 0.01 ? paddingKm / longitudeKm : 180;
  const rawMinimumLongitude = west - longitudePadding;
  const rawMaximumLongitude = east + longitudePadding;
  const crossesDateLine =
    rawMinimumLongitude < -180 ||
    rawMaximumLongitude > 180 ||
    rawMaximumLongitude - rawMinimumLongitude >= 360;
  return {
    minimumLatitude,
    maximumLatitude,
    minimumLongitude: crossesDateLine ? undefined : rawMinimumLongitude,
    maximumLongitude: crossesDateLine ? undefined : rawMaximumLongitude,
  };
}

export function sampleRouteCoordinates(
  coordinates: Coordinate[],
  maximum = MAX_ROUTE_POINTS,
): Coordinate[] {
  if (coordinates.length <= maximum) return coordinates;
  if (maximum < 2)
    throw new RangeError("A sampled route must retain both endpoints");
  return Array.from(
    { length: maximum },
    (_, index) =>
      coordinates[
        Math.round((index * (coordinates.length - 1)) / (maximum - 1))
      ]!,
  );
}

async function queuedGeocodeFetch(url: URL) {
  let releaseQueue!: () => void;
  const previous = geocodeQueue;
  geocodeQueue = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  await previous;
  const waitMs = Math.max(0, 1100 - (Date.now() - lastGeocodeStartedAt));
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
  lastGeocodeStartedAt = Date.now();
  try {
    return await fetch(url, {
      headers: publicHeaders(),
      signal: AbortSignal.timeout(15_000),
    });
  } finally {
    releaseQueue();
  }
}

async function queuedSuggestionFetch(url: URL) {
  let releaseQueue!: () => void;
  const previous = suggestionQueue;
  suggestionQueue = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  await previous;
  const waitMs = Math.max(0, 250 - (Date.now() - lastSuggestionStartedAt));
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
  lastSuggestionStartedAt = Date.now();
  try {
    return await fetch(url, {
      headers: publicHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
  } finally {
    releaseQueue();
  }
}

async function geocode(query: string): Promise<Place> {
  const cacheKey = query.trim().toLocaleLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached) return cached;

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("addressdetails", "0");

  let response: Response;
  try {
    response = await queuedGeocodeFetch(url);
  } catch {
    throw new BadGatewayException(
      "Place search is temporarily unavailable. Try again in a moment.",
    );
  }
  if (!response.ok)
    throw new BadGatewayException(
      "Place search is temporarily unavailable. Try again in a moment.",
    );
  const results = (await response.json()) as Array<{
    display_name?: unknown;
    lat?: unknown;
    lon?: unknown;
  }>;
  const result = results[0];
  const latitude = Number(result?.lat);
  const longitude = Number(result?.lon);
  if (!result || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new NotFoundException(
      `Could not find “${query}”. Add a town, region, or country and try again.`,
    );
  }
  const place = {
    label: String(result.display_name ?? query),
    latitude,
    longitude,
  };
  if (geocodeCache.size >= 200)
    geocodeCache.delete(geocodeCache.keys().next().value as string);
  geocodeCache.set(cacheKey, place);
  return place;
}

async function roadRoutes(
  origin: Place,
  destination: Place,
  options: RouteOptions,
): Promise<RouteResult[]> {
  const coordinates = [origin, ...(options.via ?? []), destination]
    .map((p) => p.longitude + "," + p.latitude)
    .join(";");
  const url = new URL(
    `https://router.project-osrm.org/route/v1/driving/${coordinates}`,
  );
  if (options.compare && !options.via?.length)
    url.searchParams.set("alternatives", "2");
  if (options.exclude?.length)
    url.searchParams.set("exclude", options.exclude.join(","));
  url.searchParams.set("overview", "full");
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("steps", "false");

  let response: Response;
  try {
    response = await fetch(url, {
      headers: publicHeaders(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new BadGatewayException(
      "Road routing is temporarily unavailable. Try again in a moment.",
    );
  }
  if (!response.ok && options.exclude?.length)
    throw new BadGatewayException(
      "Could not route with those road exclusions. Try removing a preference.",
    );
  if (!response.ok)
    throw new BadGatewayException(
      "Road routing is temporarily unavailable. Try again in a moment.",
    );
  const body = (await response.json()) as {
    code?: string;
    routes?: Array<{
      distance?: unknown;
      duration?: unknown;
      geometry?: { coordinates?: Array<[unknown, unknown]> };
    }>;
  };
  if (!body.routes?.length)
    throw new NotFoundException(
      "No driving route was found between those places.",
    );
  return body.routes.slice(0, options.compare ? 3 : 1).map((route) => {
    const routeCoordinates = (route?.geometry?.coordinates ?? []).flatMap(
      ([longitude, latitude]) => {
        const parsedLatitude = Number(latitude);
        const parsedLongitude = Number(longitude);
        return Number.isFinite(parsedLatitude) &&
          Number.isFinite(parsedLongitude)
          ? [{ latitude: parsedLatitude, longitude: parsedLongitude }]
          : [];
      },
    );
    if (body.code !== "Ok" || routeCoordinates.length < 2) {
      throw new NotFoundException(
        "No driving route was found between those places.",
      );
    }
    const coordinatesTruncated = routeCoordinates.length > MAX_ROUTE_POINTS;
    return {
      coordinates: routeCoordinates,
      distanceMeters: Number(route?.distance ?? 0),
      durationSeconds: Number(route?.duration ?? 0),
      originalCoordinateCount: routeCoordinates.length,
      coordinatesTruncated,
    };
  });
}

@Injectable()
export class TravelSearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: StatsService,
  ) {}

  async poolSummary(userId: string) {
    const records = await this.prisma.userCacheData.findMany({
      where: {
        userId,
        cache: { hides: { none: { userId } } },
      },
      select: {
        raw: true,
        cache: {
          select: {
            metadataTrusted: true,
            cacheType: true,
            finds: { where: { userId }, select: { id: true }, take: 1 },
          },
        },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: MAX_CACHE_POOL + 1,
    });
    const poolTruncated = records.length > MAX_CACHE_POOL;
    const pool = records.slice(0, MAX_CACHE_POOL);
    const typeCounts = new Map<string, number>();
    let found = 0;
    for (const { cache: shared, raw } of pool) {
      const cache = { ...shared, ...personalCacheMetadata(shared, raw) };
      const type = cache.cacheType?.trim() || "Unknown type";
      typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
      if (cache.finds.length || libraryData(raw).foundInGsak) found += 1;
    }
    const types = [...typeCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort(
        (left, right) =>
          right.count - left.count || left.name.localeCompare(right.name),
      );

    return {
      total: pool.length,
      found,
      unfound: pool.length - found,
      poolTruncated,
      types,
    };
  }

  async suggestPlaces(userId: string, query: string) {
    const normalized = query.trim().toLocaleLowerCase();
    const cacheKey = `${userId}:${normalized}`;
    const cached = suggestionCache.get(cacheKey);
    if (cached) return { suggestions: cached };

    const url = new URL("https://photon.komoot.io/api");
    url.searchParams.set("q", query.trim());
    url.searchParams.set("limit", "6");

    let response: Response;
    try {
      response = await queuedSuggestionFetch(url);
    } catch {
      throw new BadGatewayException(
        "Place suggestions are temporarily unavailable.",
      );
    }
    if (!response.ok)
      throw new BadGatewayException(
        "Place suggestions are temporarily unavailable.",
      );
    const suggestions = placeSuggestionsFromPhoton(await response.json()).slice(
      0,
      6,
    );
    if (suggestionCache.size >= 300)
      suggestionCache.delete(suggestionCache.keys().next().value as string);
    suggestionCache.set(cacheKey, suggestions);
    return { suggestions };
  }

  async search(
    userId: string,
    input: RouteOptions & {
      mode: "nearby" | "route";
      origin: string;
      destination?: string;
      radiusKm: number;
      includeFound: boolean;
      mysteryCaches: Array<{
        id: string;
        gcCode: string;
        name: string;
        latitude: number;
        longitude: number;
        country?: string;
        region?: string;
        county?: string;
      }>;
      originPlace?: Place;
      destinationPlace?: Place;
      preferredType?: string;
      target?: string;
      gapFilters?: Array<"missing_dt" | "missing_jasmer" | "missing_county">;
    },
  ) {
    const gapFilterSet = new Set(input.gapFilters ?? []);
    const statsJson = await this.stats.snapshotForUser(userId);
    const foundDtKeys = new Set<string>(
      Array.isArray(statsJson?.difficultyTerrain)
        ? statsJson.difficultyTerrain
            .filter((cell: any) => Number(cell?.count ?? 0) > 0)
            .map(
              (cell: any) =>
                `${Number(cell.difficulty).toFixed(1)}/${Number(cell.terrain).toFixed(1)}`,
            )
        : [],
    );
    const foundJasmerMonths = new Set<string>(
      Array.isArray(statsJson?.hiddenMonthMatrix)
        ? statsJson.hiddenMonthMatrix
            .filter(
              (entry: any) =>
                Number(entry?.count ?? 0) > 0 && typeof entry?.key === "string",
            )
            .map((entry: any) => entry.key)
        : [],
    );
    const foundCounties = new Set<string>(
      Array.isArray(statsJson?.counties)
        ? statsJson.counties
            .filter(
              (entry: any) =>
                Number(entry?.count ?? 0) > 0 && typeof entry?.key === "string",
            )
            .map((entry: any) => entry.key.trim().toLowerCase())
        : [],
    );

    const annotateGaps = (
      candidate: TravelCandidate,
    ): TravelCandidate | null => {
      if (input.avoid?.some((point) => haversineKm(point, candidate) <= 5))
        return null;
      if (input.preferredType && candidate.cacheType !== input.preferredType)
        return null;
      if (
        input.target &&
        candidate.hiddenDate?.slice(0, 7) !== input.target &&
        `${candidate.difficulty?.toFixed(1)}/${candidate.terrain?.toFixed(1)}` !==
          input.target
      )
        return null;
      if (candidate.found) {
        return gapFilterSet.size > 0 ? null : candidate;
      }
      const fillsGaps: string[] = [];
      let matchesDt = false;
      let matchesJasmer = false;
      let matchesCounty = false;

      if (candidate.difficulty != null && candidate.terrain != null) {
        const dtKey = `${candidate.difficulty.toFixed(1)}/${candidate.terrain.toFixed(1)}`;
        if (!foundDtKeys.has(dtKey)) {
          fillsGaps.push(`Missing D/T ${dtKey}`);
          matchesDt = true;
        }
      }
      if (candidate.hiddenDate) {
        const ym = candidate.hiddenDate.slice(0, 7);
        if (!foundJasmerMonths.has(ym)) {
          fillsGaps.push(`Missing Jasmer ${ym}`);
          matchesJasmer = true;
        }
      }
      if (
        candidate.county?.trim() &&
        candidate.county.trim().toLowerCase() !== "unknown"
      ) {
        if (!foundCounties.has(candidate.county.trim().toLowerCase())) {
          fillsGaps.push(`New county: ${candidate.county}`);
          matchesCounty = true;
        }
      }

      if (gapFilterSet.size > 0) {
        const matched =
          (gapFilterSet.has("missing_dt") && matchesDt) ||
          (gapFilterSet.has("missing_jasmer") && matchesJasmer) ||
          (gapFilterSet.has("missing_county") && matchesCounty);
        if (!matched) {
          return null;
        }
      }

      return fillsGaps.length > 0 ? { ...candidate, fillsGaps } : candidate;
    };

    const origin = input.originPlace ?? (await geocode(input.origin));
    const destination =
      input.mode === "route"
        ? (input.destinationPlace ?? (await geocode(input.destination!)))
        : undefined;
    const routes = destination
      ? await roadRoutes(origin, destination, input)
      : [undefined];
    const bounds = travelSearchBounds(
      routes.flatMap((route) => route?.coordinates ?? [origin]),
      input.radiusKm,
    );
    const latitude = {
      gte: bounds.minimumLatitude,
      lte: bounds.maximumLatitude,
    };
    const longitude =
      bounds.minimumLongitude === undefined ||
      bounds.maximumLongitude === undefined
        ? undefined
        : { gte: bounds.minimumLongitude, lte: bounds.maximumLongitude };

    const mysteryCodes = [
      ...new Set(
        input.mysteryCaches.map(({ gcCode }) => gcCode.trim().toUpperCase()),
      ),
    ];
    const mysteryStatuses = mysteryCodes.length
      ? await this.prisma.cache.findMany({
          where: { gcCode: { in: mysteryCodes } },
          select: {
            gcCode: true,
            metadataTrusted: true,
            difficulty: true,
            terrain: true,
            hiddenDate: true,
            county: true,
            region: true,
            country: true,
            userData: {
              where: { userId },
              select: { raw: true, updatedAt: true },
              take: 1,
            },
            finds: { where: { userId }, select: { id: true }, take: 1 },
            hides: { where: { userId }, select: { id: true }, take: 1 },
          },
        })
      : [];
    const statusByCode = new Map(
      mysteryStatuses.map((cache) => [cache.gcCode, cache]),
    );
    const mysteryCandidates = mergeTravelCandidates(
      [],
      input.mysteryCaches.flatMap((cache): TravelCandidate[] => {
        const gcCode = cache.gcCode.trim().toUpperCase();
        const status = statusByCode.get(gcCode);
        const info = libraryData(status?.userData?.[0]?.raw);
        if (
          status?.hides.length || info.ownedInGsak ||
          ["Disabled", "Archived"].includes(info.state)
        )
          return [];
        const metadata = status?.userData?.length
          ? {
              ...status,
              ...personalCacheMetadata(status, status.userData[0]?.raw),
            }
          : null;
        const mysteryCandidate: TravelCandidate = {
          ...cache,
          gcCode,
          cacheType: "Mystery Cache",
          difficulty:
            metadata?.difficulty == null ? null : Number(metadata.difficulty),
          terrain: metadata?.terrain == null ? null : Number(metadata.terrain),
          size: null,
          country: cache.country ?? metadata?.country ?? null,
          region: cache.region ?? metadata?.region ?? null,
          county: cache.county ?? metadata?.county ?? null,
          hiddenDate: metadata?.hiddenDate?.toISOString().slice(0, 10) ?? null,
          updatedAt: status?.userData?.[0]?.updatedAt?.toISOString(),
          found: info.foundInGsak || Boolean(status?.finds.length),
          source: "mystery",
        };
        const annotated = annotateGaps(mysteryCandidate);
        return annotated ? [annotated] : [];
      }),
    );
    const mysteryByCode = new Set(mysteryCodes);
    const scans = routes.map((route) =>
      routeScan(
        origin,
        input.radiusKm,
        input.includeFound,
        MAX_RECOMMENDATIONS,
        route?.coordinates,
        input.locks,
      ),
    );
    scans.forEach((scan) => scan.add(mysteryCandidates));
    let importedCacheCount = 0;
    let matchingMysteries = 0;
    let afterId: string | undefined;
    // Page the whole geographical subset and keep only the leading results.
    // An import's age never decides whether a waypoint is eligible.
    for (;;) {
      const records = await this.prisma.userCacheData.findMany({
        where: {
          userId,
          ...(afterId && { id: { gt: afterId } }),
          cache: {
            hides: { none: { userId } },
            OR: [
              { latitude, ...(longitude ? { longitude } : {}) },
              {
                corrections: {
                  some: {
                    userId,
                    latitude,
                    ...(longitude ? { longitude } : {}),
                  },
                },
              },
              {
                metadataTrusted: false,
                userData: {
                  some: {
                    userId,
                    AND: [
                      {
                        raw: {
                          path: ["geostatsMetadata", "latitude"],
                          ...latitude,
                        },
                      },
                      ...(longitude
                        ? [
                            {
                              raw: {
                                path: ["geostatsMetadata", "longitude"],
                                ...longitude,
                              },
                            },
                          ]
                        : []),
                    ],
                  },
                },
              },
            ],
          },
        },
        select: {
          id: true,
          updatedAt: true,
          raw: true,
          cache: {
            select: {
              id: true,
              gcCode: true,
              name: true,
              metadataTrusted: true,
              cacheType: true,
              difficulty: true,
              terrain: true,
              size: true,
              latitude: true,
              longitude: true,
              country: true,
              region: true,
              county: true,
              hiddenDate: true,
              finds: { where: { userId }, select: { id: true }, take: 1 },
              corrections: {
                where: { userId },
                select: { latitude: true, longitude: true },
                take: 1,
              },
            },
          },
        },
        orderBy: { id: "asc" },
        take: SEARCH_PAGE_SIZE,
      });
      importedCacheCount += records.length;
      const candidates = records.flatMap(
        ({ cache: shared, raw, updatedAt }): TravelCandidate[] => {
          if (mysteryByCode.has(shared.gcCode)) {
            matchingMysteries++;
            return [];
          }
          const personal = personalCacheMetadata(shared, raw);
          const cache = { ...shared, ...personal };
          const info = libraryData(raw);
          if (info.ownedInGsak || ["Disabled", "Archived"].includes(info.state)) return [];
          const correction = cache.corrections[0];
          if (!correction && shared.metadataTrusted === false && personal.latitude == null) return [];
          const candidate: TravelCandidate = {
            id: cache.id,
            gcCode: cache.gcCode,
            name: cache.name,
            cacheType: cache.cacheType,
            difficulty:
              cache.difficulty === null ? null : Number(cache.difficulty),
            terrain: cache.terrain === null ? null : Number(cache.terrain),
            size: cache.size,
            latitude: Number(correction?.latitude ?? cache.latitude),
            longitude: Number(correction?.longitude ?? cache.longitude),
            country: cache.country,
            region: cache.region,
            county: cache.county,
            hiddenDate: cache.hiddenDate
              ? cache.hiddenDate.toISOString().slice(0, 10)
              : null,
            updatedAt: updatedAt?.toISOString(),
            found: info.foundInGsak || cache.finds.length > 0,
            source: "imported",
          };
          const annotated = annotateGaps(candidate);
          return annotated ? [annotated] : [];
        },
      );
      scans.forEach((scan) => scan.add(candidates));
      if (records.length < SEARCH_PAGE_SIZE) break;
      afterId = records.at(-1)!.id;
    }
    const results = routes.map((route, index) => ({
      ...scans[index]!.finish(),
      ...(route &&
        input.compare && {
          line: sampleRouteCoordinates(route.coordinates).map((p) => [
            p.longitude,
            p.latitude,
          ]),
        }),
      mode: input.mode,
      radiusKm: input.radiusKm,
      origin,
      destination,
      route: route
        ? {
            distanceMeters: route.distanceMeters,
            durationSeconds: route.durationSeconds,
            geometryPointCount: Math.min(
              MAX_ROUTE_POINTS,
              route.coordinates.length,
            ),
            originalGeometryPointCount: route.originalCoordinateCount,
            geometryTruncated: route.coordinatesTruncated,
          }
        : undefined,
      progress: {
        total: Number(statsJson?.totalFinds ?? 0),
        dt: foundDtKeys.size,
        months: foundJasmerMonths.size,
        days: statsJson?.foundDateMatrix?.length ?? 0,
      },
      importedCacheCount,
      mysteryCacheCount: mysteryCandidates.length,
      searchedCacheCount:
        importedCacheCount + mysteryCandidates.length - matchingMysteries,
      poolTruncated: false,
      resultLimit: MAX_RECOMMENDATIONS,
      attribution: {
        places: "© OpenStreetMap contributors",
        routing: route ? "Routing by OSRM" : undefined,
      },
    }));
    return { ...results[0]!, alternatives: results.slice(1) };
  }
}
