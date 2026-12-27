import { countryCodeOverride, countryNameKey, isTurkeyScratchCountry, splitWorldTerritories, TURKEY_REGION_BOUNDARY_SOURCE, type ScratchBoundarySource, WORLD_COUNTRY_GEOJSON_URL, worldTerritory } from "@geostats/shared";
import type { ScratchMapLevel } from "../components/scratch-map";

export const COUNTRY_GEOJSON_URL = WORLD_COUNTRY_GEOJSON_URL;
export const COUNTRY_KEY_PROPERTY = "countryNameKey";
export const SWEDEN_REGION_GEOJSON_URL =
  "https://raw.githubusercontent.com/okfse/sweden-geojson/master/swedish_regions.geojson";
export const SWEDEN_COUNTY_GEOJSON_URL =
  "https://raw.githubusercontent.com/okfse/sweden-geojson/master/swedish_municipalities.geojson";
export const GEOBOUNDARIES_BASE_URL =
  "https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/9469f09592ced973a3448cf66b6100b741b64c0d/releaseData/gbOpen";

export type ScratchBoundaryConfig = {
  source: ScratchBoundarySource;
  propertyName: string;
  center: [number, number];
  zoom: number;
  isDetail: boolean;
};

type CountryFeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Geometry, Record<string, unknown> | null>;

const UNKNOWN_LOCATION_NAMES = new Set(["", "none", "unknown", "not chosen"]);
let countryGeoJsonRequest: Promise<CountryFeatureCollection> | undefined;
const countryCodeCache = new Map<string, Promise<string | null>>();
const countryFlagCodeCache = new Map<string, Promise<string | null>>();
const boundarySupportCache = new Map<string, Promise<boolean>>();

export const countryConfig: ScratchBoundaryConfig = {
  source: COUNTRY_GEOJSON_URL,
  propertyName: "name",
  center: [11, 24],
  zoom: 1.22,
  isDetail: false
};

export function isUnknownLocationName(name: string | null | undefined) {
  return UNKNOWN_LOCATION_NAMES.has((name ?? "").trim().toLowerCase());
}

export function filterKnownLocationBuckets<T extends { name: string }>(buckets: T[]) {
  return buckets.filter((bucket) => !isUnknownLocationName(bucket.name));
}

export function countryFlagCodeFromProperties(countryName: string, properties: Record<string, unknown>) {
  const override = countryCodeOverride(countryName)?.alpha2;
  if (override) {
    return override.toLowerCase();
  }

  const countryCode = String(properties["ISO3166-1-Alpha-2"] ?? "").trim();
  return /^[A-Z]{2}$/.test(countryCode) ? countryCode.toLowerCase() : null;
}

function geoBoundariesUrl(countryCode: string, boundaryLevel: "ADM1" | "ADM2") {
  return `${GEOBOUNDARIES_BASE_URL}/${countryCode}/${boundaryLevel}/geoBoundaries-${countryCode}-${boundaryLevel}_simplified.geojson`;
}

function boundaryFileExists(url: string) {
  const existing = boundarySupportCache.get(url);
  if (existing) {
    return existing;
  }

  const request = fetch(url, { method: "HEAD" })
    .then((response) => response.ok)
    .catch(() => false);
  boundarySupportCache.set(url, request);
  return request;
}

export function loadCountryGeoJson() {
  if (countryGeoJsonRequest) return countryGeoJsonRequest;
  countryGeoJsonRequest = fetch(COUNTRY_GEOJSON_URL)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error("Could not load country boundary data");
      }
      const geoJson = (await response.json()) as CountryFeatureCollection;
      geoJson.features = splitWorldTerritories(geoJson.features);
      for (const feature of geoJson.features) {
        if (typeof feature.properties?.name === "string") {
          feature.properties[COUNTRY_KEY_PROPERTY] = countryNameKey(feature.properties.name);
        }
      }
      return geoJson;
    })
    .catch((error: unknown) => {
      countryGeoJsonRequest = undefined;
      throw error;
    });
  return countryGeoJsonRequest;
}

async function loadCountryCode(countryName: string) {
  const territory = worldTerritory(countryName);
  if (territory) return territory.alpha3;
  const key = countryNameKey(countryName);
  const existing = countryCodeCache.get(key);
  if (existing) {
    return existing;
  }

  const request = loadCountryGeoJson()
    .then((geoJson) => {
      const override = countryCodeOverride(countryName)?.alpha3;
      if (override) {
        return override;
      }

      const feature = geoJson.features.find((candidate) =>
        countryNameKey(String(candidate.properties?.name ?? "")) === key
      );
      const countryCode = String(feature?.properties?.["ISO3166-1-Alpha-3"] ?? "").trim();
      return /^[A-Z]{3}$/.test(countryCode) ? countryCode : null;
    })
    .catch(() => null);

  countryCodeCache.set(key, request);
  return request;
}

export async function loadCountryFlagCode(countryName: string) {
  const territory = worldTerritory(countryName);
  if (territory) return territory.alpha2?.toLowerCase() ?? null;
  const key = countryNameKey(countryName);
  const existing = countryFlagCodeCache.get(key);
  if (existing) {
    return existing;
  }

  const request = loadCountryGeoJson()
    .then((geoJson) => {
      const feature = geoJson.features.find((candidate) =>
        countryNameKey(String(candidate.properties?.name ?? "")) === key
      );
      return countryFlagCodeFromProperties(countryName, feature?.properties ?? {});
    })
    .catch(() => null);

  countryFlagCodeCache.set(key, request);
  return request;
}

export async function boundaryConfigForLevel(level: ScratchMapLevel, selectedCountry: string | null | undefined) {
  if (level === "countries" || !selectedCountry || isUnknownLocationName(selectedCountry)) {
    return countryConfig;
  }

  if (selectedCountry === "Sweden" && level === "regions") {
    return {
      source: SWEDEN_REGION_GEOJSON_URL,
      propertyName: "name",
      center: [15.2, 62.1] as [number, number],
      zoom: 3.65,
      isDetail: true
    };
  }

  if (selectedCountry === "Sweden" && level === "counties") {
    return {
      source: SWEDEN_COUNTY_GEOJSON_URL,
      propertyName: "kom_namn",
      center: [15.2, 62.1] as [number, number],
      zoom: 3.65,
      isDetail: true
    };
  }

  const isTurkey = isTurkeyScratchCountry(selectedCountry);
  if (isTurkey && level === "regions") {
    return {
      ...countryConfig,
      source: TURKEY_REGION_BOUNDARY_SOURCE,
      isDetail: true
    };
  }

  const countryCode = isTurkey ? "TUR" : await loadCountryCode(selectedCountry);
  if (!countryCode) {
    return countryConfig;
  }

  const url = geoBoundariesUrl(countryCode, isTurkey || level === "regions" ? "ADM1" : "ADM2");
  if (!(await boundaryFileExists(url))) {
    return countryConfig;
  }

  return {
    source: url,
    propertyName: "shapeName",
    center: countryConfig.center,
    zoom: countryConfig.zoom,
    isDetail: true
  };
}
