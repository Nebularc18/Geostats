import {
  countryCodeOverride,
  countryNameKey,
  isTurkeyScratchCountry,
  TURKEY_REGION_BOUNDARY_SOURCE,
  turkeyScratchProvince,
  WORLD_COUNTRY_GEOJSON_URL,
  worldTerritory
} from "@geostats/shared";
import type { CountryBadgeSummary } from "@geostats/stats";
import { Injectable } from "@nestjs/common";

type Position = [number, number];
type Ring = Position[];
type PolygonCoordinates = Ring[];
type MultiPolygonCoordinates = PolygonCoordinates[];
type BoundingBox = [minLng: number, minLat: number, maxLng: number, maxLat: number];

type BoundaryGeometry =
  | { type: "Polygon"; coordinates: PolygonCoordinates }
  | { type: "MultiPolygon"; coordinates: MultiPolygonCoordinates };

type BoundaryFeature = {
  properties?: Record<string, unknown> | null;
  geometry?: BoundaryGeometry | null;
};

type BoundaryFeatureCollection = {
  features?: BoundaryFeature[];
};

type IndexedPolygon = {
  bbox: BoundingBox;
  rings: PolygonCoordinates;
};

type IndexedFeature = {
  name: string;
  bbox: BoundingBox;
  polygons: IndexedPolygon[];
};

type IndexedBoundary = {
  bbox: BoundingBox | null;
  totalRegions: number;
  features: IndexedFeature[];
};

type CountryCodes = {
  alpha2: string | null;
  alpha3: string | null;
};

export interface CountryBadgeFindInput {
  country: string | null | undefined;
  region: string | null | undefined;
  county: string | null | undefined;
  latitude: number;
  longitude: number;
}

const UNKNOWN_LOCATION_NAMES = new Set(["", "none", "unknown", "not chosen"]);
const SWEDEN_COUNTRY_KEY = countryNameKey("Sweden");
const SWEDEN_REGION_GEOJSON_URL =
  "https://raw.githubusercontent.com/okfse/sweden-geojson/master/swedish_regions.geojson";
const GEOBOUNDARIES_BASE_URL =
  "https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/9469f09592ced973a3448cf66b6100b741b64c0d/releaseData/gbOpen";
const FETCH_TIMEOUT_MS = 20_000;

function isUnknownLocationName(value: string | null | undefined): boolean {
  return UNKNOWN_LOCATION_NAMES.has((value ?? "").trim().toLowerCase());
}

function emptyBbox(): BoundingBox {
  return [Infinity, Infinity, -Infinity, -Infinity];
}

function extendBbox(target: BoundingBox, lng: number, lat: number): void {
  if (lng < target[0]) target[0] = lng;
  if (lat < target[1]) target[1] = lat;
  if (lng > target[2]) target[2] = lng;
  if (lat > target[3]) target[3] = lat;
}

function mergeBbox(target: BoundingBox, source: BoundingBox): void {
  if (source[0] < target[0]) target[0] = source[0];
  if (source[1] < target[1]) target[1] = source[1];
  if (source[2] > target[2]) target[2] = source[2];
  if (source[3] > target[3]) target[3] = source[3];
}

function pointInBbox(lng: number, lat: number, bbox: BoundingBox): boolean {
  return lng >= bbox[0] && lng <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

function pointInRing(longitude: number, latitude: number, ring: Ring): boolean {
  let inside = false;
  for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current++) {
    const [currentLongitude, currentLatitude] = ring[current] ?? [0, 0];
    const [previousLongitude, previousLatitude] = ring[previous] ?? [0, 0];
    const crosses =
      currentLatitude > latitude !== previousLatitude > latitude &&
      longitude <
        ((previousLongitude - currentLongitude) * (latitude - currentLatitude)) /
          (previousLatitude - currentLatitude || Number.EPSILON) +
          currentLongitude;
    if (crosses) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInIndexedPolygon(longitude: number, latitude: number, polygon: IndexedPolygon): boolean {
  if (!pointInBbox(longitude, latitude, polygon.bbox)) {
    return false;
  }
  const [outerRing, ...holes] = polygon.rings;
  if (!outerRing || !pointInRing(longitude, latitude, outerRing)) {
    return false;
  }
  return !holes.some((hole) => pointInRing(longitude, latitude, hole));
}

function indexBoundaryCollection(collection: BoundaryFeatureCollection, propertyName: string): IndexedBoundary {
  const rawFeatures = collection.features ?? [];
  const uniqueNames = new Set<string>();
  const indexedFeatures: IndexedFeature[] = [];
  const overallBbox = emptyBbox();
  let hasAnyBounds = false;

  for (const feature of rawFeatures) {
    const name = String(feature.properties?.[propertyName] ?? "").trim();
    if (name) {
      uniqueNames.add(name);
    }
    const geometry = feature.geometry;
    if (!geometry) continue;
    const rawPolygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    const polygons: IndexedPolygon[] = [];
    const featureBbox = emptyBbox();
    let hasFeatureBounds = false;

    for (const rings of rawPolygons) {
      const outer = rings[0];
      if (!outer || outer.length === 0) continue;
      const polyBbox = emptyBbox();
      for (const [lng, lat] of outer) {
        extendBbox(polyBbox, lng, lat);
      }
      polygons.push({ bbox: polyBbox, rings });
      mergeBbox(featureBbox, polyBbox);
      hasFeatureBounds = true;
    }

    if (hasFeatureBounds && polygons.length > 0) {
      indexedFeatures.push({ name, bbox: featureBbox, polygons });
      mergeBbox(overallBbox, featureBbox);
      hasAnyBounds = true;
    }
  }

  return {
    bbox: hasAnyBounds ? overallBbox : null,
    totalRegions: uniqueNames.size,
    features: indexedFeatures
  };
}

function countMatchedBoundaryRegions(points: Position[], boundary: IndexedBoundary): number {
  if (!boundary.bbox || boundary.features.length === 0 || points.length === 0) {
    return 0;
  }
  const matched = new Set<string>();
  const [minLng, minLat, maxLng, maxLat] = boundary.bbox;

  for (const [longitude, latitude] of points) {
    if (longitude < minLng || longitude > maxLng || latitude < minLat || latitude > maxLat) {
      continue;
    }
    for (const feature of boundary.features) {
      if (!pointInBbox(longitude, latitude, feature.bbox)) {
        continue;
      }
      if (feature.polygons.some((polygon) => pointInIndexedPolygon(longitude, latitude, polygon))) {
        if (!isUnknownLocationName(feature.name)) {
          matched.add(feature.name);
        }
        break;
      }
    }
  }
  return matched.size;
}

function badgeScore(badge: CountryBadgeSummary): number {
  return badge.totalRegions && badge.totalRegions > 0
    ? (badge.completedRegions / badge.totalRegions) * 100
    : badge.completedRegions;
}

class TransientBoundaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransientBoundaryError";
  }
}

@Injectable()
export class CountryBadgesService {
  private countryCodeIndexPromise?: Promise<Map<string, CountryCodes>>;
  private readonly boundaryCache = new Map<string, Promise<IndexedBoundary | null>>();
  private fetchFn: typeof fetch = globalThis.fetch;

  static withFetch(fetchFn: typeof fetch): CountryBadgesService {
    const service = new CountryBadgesService();
    service.fetchFn = fetchFn;
    return service;
  }

  async computeForFinds(finds: CountryBadgeFindInput[]): Promise<{ badges: CountryBadgeSummary[]; complete: boolean }> {
    const groups = new Map<string, { name: string; dbRegions: Set<string> }>();
    const allPoints: Position[] = [];

    for (const find of finds) {
      if (Number.isFinite(find.longitude) && Number.isFinite(find.latitude)) {
        allPoints.push([find.longitude, find.latitude]);
      }
      const country = (find.country ?? "").trim();
      if (isUnknownLocationName(country)) {
        continue;
      }
      const key = countryNameKey(country);
      let group = groups.get(key);
      if (!group) {
        group = { name: country, dbRegions: new Set<string>() };
        groups.set(key, group);
      }

      let region = (find.region ?? "").trim();
      if (isTurkeyScratchCountry(country)) {
        const province = turkeyScratchProvince(region) ?? turkeyScratchProvince((find.county ?? "").trim());
        region = province?.region ?? "";
      }
      if (!isUnknownLocationName(region)) {
        group.dbRegions.add(region);
      }
    }

    if (groups.size === 0) {
      return { badges: [], complete: true };
    }

    let complete = true;
    const entries = [...groups.values()];
    const resolved = await Promise.all(
      entries.map(async (group): Promise<CountryBadgeSummary | null> => {
        const [codesResult, boundaryResult] = await Promise.all([
          this.resolveCountryCodes(group.name).catch(() => {
            complete = false;
            return { alpha2: null, alpha3: null };
          }),
          this.resolveBoundaryForCountry(group.name).catch(() => {
            complete = false;
            return null;
          })
        ]);

        const flagCode = codesResult.alpha2;
        if (boundaryResult) {
          const matchedRegions = countMatchedBoundaryRegions(allPoints, boundaryResult);
          const completedRegions = matchedRegions > 0 ? matchedRegions : group.dbRegions.size;
          if (completedRegions === 0) {
            return null;
          }
          return {
            name: group.name,
            completedRegions,
            totalRegions: boundaryResult.totalRegions > 0 ? boundaryResult.totalRegions : null,
            flagCode
          };
        }

        const completedRegions = group.dbRegions.size;
        if (completedRegions === 0) {
          return null;
        }
        return {
          name: group.name,
          completedRegions,
          totalRegions: null,
          flagCode
        };
      })
    );

    const badges = resolved
      .filter((badge): badge is CountryBadgeSummary => badge !== null)
      .sort((a, b) => badgeScore(b) - badgeScore(a) || a.name.localeCompare(b.name));

    return { badges, complete };
  }

  private async resolveCountryCodes(countryName: string): Promise<CountryCodes> {
    const territory = worldTerritory(countryName);
    if (territory) {
      return {
        alpha2: territory.alpha2?.toLowerCase() ?? null,
        alpha3: territory.alpha3 ?? null
      };
    }

    const override = countryCodeOverride(countryName);
    if (override) {
      return {
        alpha2: override.alpha2.toLowerCase(),
        alpha3: override.alpha3
      };
    }

    const index = await this.loadCountryCodeIndex();
    return index.get(countryNameKey(countryName)) ?? { alpha2: null, alpha3: null };
  }

  private loadCountryCodeIndex(): Promise<Map<string, CountryCodes>> {
    if (this.countryCodeIndexPromise) {
      return this.countryCodeIndexPromise;
    }

    this.countryCodeIndexPromise = this.fetchJson<BoundaryFeatureCollection>(WORLD_COUNTRY_GEOJSON_URL)
      .then((collection) => {
        const index = new Map<string, CountryCodes>();
        for (const feature of collection.features ?? []) {
          const name = String(feature.properties?.name ?? "").trim();
          if (!name) continue;
          const alpha2Raw = String(feature.properties?.["ISO3166-1-Alpha-2"] ?? "").trim();
          const alpha3Raw = String(feature.properties?.["ISO3166-1-Alpha-3"] ?? "").trim();
          const key = countryNameKey(name);
          if (!index.has(key)) {
            index.set(key, {
              alpha2: /^[A-Z]{2}$/.test(alpha2Raw) ? alpha2Raw.toLowerCase() : null,
              alpha3: /^[A-Z]{3}$/.test(alpha3Raw) ? alpha3Raw : null
            });
          }
        }
        return index;
      })
      .catch((error) => {
        this.countryCodeIndexPromise = undefined;
        throw error;
      });

    return this.countryCodeIndexPromise;
  }

  private async resolveBoundaryForCountry(countryName: string): Promise<IndexedBoundary | null> {
    if (countryNameKey(countryName) === SWEDEN_COUNTRY_KEY) {
      return this.loadIndexedBoundary(SWEDEN_REGION_GEOJSON_URL, "name");
    }

    if (isTurkeyScratchCountry(countryName)) {
      const cacheKey = "turkey:regions";
      const existing = this.boundaryCache.get(cacheKey);
      if (existing) return existing;
      const request = TURKEY_REGION_BOUNDARY_SOURCE.load()
        .then((collection) => indexBoundaryCollection(collection as BoundaryFeatureCollection, "name"))
        .catch((error) => {
          this.boundaryCache.delete(cacheKey);
          throw error;
        });
      this.boundaryCache.set(cacheKey, request);
      return request;
    }

    const { alpha3 } = await this.resolveCountryCodes(countryName);
    if (!alpha3) {
      return null;
    }
    const url = `${GEOBOUNDARIES_BASE_URL}/${alpha3}/ADM1/geoBoundaries-${alpha3}-ADM1_simplified.geojson`;
    return this.loadIndexedBoundary(url, "shapeName");
  }

  private loadIndexedBoundary(url: string, propertyName: string): Promise<IndexedBoundary | null> {
    const existing = this.boundaryCache.get(url);
    if (existing) {
      return existing;
    }

    const request = this.fetchBoundaryCollection(url)
      .then((collection) => (collection ? indexBoundaryCollection(collection, propertyName) : null))
      .catch((error) => {
        this.boundaryCache.delete(url);
        throw error;
      });
    this.boundaryCache.set(url, request);
    return request;
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const response = await this.fetchFn(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) {
      throw new TransientBoundaryError(`Boundary request failed with ${response.status}`);
    }
    return (await response.json()) as T;
  }

  private async fetchBoundaryCollection(url: string): Promise<BoundaryFeatureCollection | null> {
    const response = await this.fetchFn(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new TransientBoundaryError(`Boundary request failed with ${response.status}`);
    }
    return (await response.json()) as BoundaryFeatureCollection;
  }
}
