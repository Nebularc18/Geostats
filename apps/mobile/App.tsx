import { StatusBar } from "expo-status-bar";
import { fetch as expoFetch } from "expo/fetch";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, FlatList, Image, Platform, Pressable, ScrollView, SectionList, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import * as Clipboard from "expo-clipboard";
import * as Sharing from "expo-sharing";
import * as Updates from "expo-updates";
import { mergeDeviceMystery, mysteryFieldFingerprints, type MysterySyncField } from "./mystery-sync";
import { MysteryBrowser } from "./mystery-browser";
import { FriendsScreen } from "./screens/friends-screen";
import { GoalsScreen } from "./screens/goals-screen";
import { LogbookScreen } from "./screens/logbook-screen";
import { FieldHubScreen } from "./screens/field-hub-screen";
import MapView, { Callout, Marker, Polygon, Polyline, PROVIDER_GOOGLE, type MapStyleElement, type Region } from "react-native-maps";
import * as Linking from "expo-linking";
import { ClerkProvider, useAuth, useClerk } from "@clerk/expo";
import { useHostedAuth } from "@clerk/expo/hosted-auth";
import { tokenCache } from "@clerk/expo/token-cache";
import {
  MAX_TRAVEL_DIRECTIONS_STOPS, countryCodeOverride, countryNameKey, isTurkeyScratchCountry, mysteryFinalCoordinate, moveTravelStop, normalizeAccountTravelPlan, normalizeTravelPlan,
  splitWorldTerritories, TURKEY_REGION_BOUNDARY_SOURCE, type ScratchBoundarySource, travelPlanDirectionsUrl, travelPlanGpx, type AccountTravelPlan, type TravelPlan, WORLD_COUNTRY_GEOJSON_URL, worldTerritory
} from "@geostats/shared";
import { CACHE_IMPORT_MODES, DEFAULT_MYSTERY_AI_CHECKER_MODE, formatCacheImportPreview, formatImportReceipt, isSafeMysteryAttempt, isSafeMysterySnapshot, type ImportHub, type ImportReceipt, MAX_MYSTERY_WORKSPACES_PER_OWNER, MYSTERY_AI_CHECKER_MODE_OPTIONS, type MysteryAiCheckerMode, normalizeMysteryListing, parseCoordinate, type MysteryListing, type MergeableMysteryCache, stableJsonStringify } from "@geostats/shared";
import { openImportInbox } from "./import-inbox";
import { type UploadAsset, createCacheImportFlow, pickAndUploadDocument, type CacheImportState } from "./upload";
import { MAX_MYSTERY_GPX_BYTES, mysteryAiPrompt, mysteryCodeFromText, parseMysteryGpx, refreshMysteryListing, selectMysteryImports } from "./mystery-tools";
import { groupTrackableJourneyPoints, hasNativeMapSupport, scratchMapGeometryBudget, SCRATCH_WORLD_REGION, selectNativeMapPoints } from "./mobile-map";
import { formatShortDt, ftfRowToListPoint, ftfRowToMapPoint, hasDtData } from "./ftf-points";
import { schedulePostImportStatsRefresh } from "./import-refresh";
import { clearImportStatusTracking, importStatusScopeKey, observeImportStatuses } from "./import-status";
import {
  getStatsSummaryCache,
  getStatsSummaryCacheGeneration,
  invalidateStatsSummary,
  requestStatsSummary,
  statsSummaryCacheKey,
  subscribeStatsSummaryCache,
  type StatsSummaryCacheEvent
} from "./stats-cache";
import {
  MAX_MYSTERY_SNAPSHOT_BYTES,
  mysterySnapshotByteLength,
  mysteryStorageNamespace,
  readJsonArrayWithRecovery,
  replaceJsonFile,
  safeRecipientMysteryImage,
} from "./mystery-storage";

type CountBucket = { key: string; count: number };
type LocationBucket = { name: string; count: number };
type PercentBucket = CountBucket & { percent: number };
type CachePoint = { id: string; gcCode: string; name: string; cacheType: string | null; difficulty?: number | null; terrain?: number | null; size?: string | null; latitude: number; longitude: number; foundAt?: string; placedAt?: string; isOwnHide?: boolean };
type ImportListItem = { id: string; fileName: string; source: string; status: string; createdAt: string; errorMessage: string | null; receipt?: ImportReceipt | null; retryable?: boolean };
type AuthConfig = { mode: "dev" | "clerk" | "password"; providerName: string; clerkPublishableKey?: string };
type ServerProbeState = {
  url: string | null;
  status: "checking" | "connected" | "unreachable";
  config: AuthConfig;
};
type ScratchLevel = "countries" | "regions" | "counties";
type ScreenId = "dashboard" | "explore" | "field" | "upload" | "imports" | "stats" | "logbook" | "goals" | "friends" | "ftf" | "hides" | "milestones" | "map" | "mysteries" | "travel" | "trackables" | "scratch" | "challenges" | "profile";
type Session = { token: string; user: { id: string; email: string; username: string } };
type CheckState = "correct" | "wrong" | "unchecked";
type MysteryStatus = "solving" | "solved" | "planned" | "archived";
type AttemptKind = "coordinate" | "keyword" | "approach";
type AppUser = { id: string; username: string };
type CoordinateAttempt = {
  id: string;
  kind?: AttemptKind;
  latitude?: number;
  longitude?: number;
  answer?: string;
  finalLatitude?: number;
  finalLongitude?: number;
  state: CheckState | "planned";
  createdAt: string;
  updatedAt?: string;
  geocachingSyncedAt?: string;
};
type MysteryCache = MysteryListing & {
  id: string;
  gcCode: string;
  name: string;
  area: string;
  county?: string;
  country: string;
  region?: string;
  locality?: string;
  trip?: string;
  tripUpdatedAt?: string;
  syncConflicts?: MergeableMysteryCache["syncConflicts"];
  status: MysteryStatus;
  statusUpdatedAt?: string;
  publishedLatitude: number;
  publishedLongitude: number;
  notes: string;
  fieldNotes: string;
  clues: string[];
  image?: string;
  listingComplete?: boolean;
  sharedWith: AppUser[];
  attempts: CoordinateAttempt[];
  sharedBy?: AppUser;
  sharedWorkspaceId?: string;
};
type SharedMysteryGrant = {
  workspaceId: string;
  mystery: MysteryCache;
  owner: AppUser;
  sharedWith: AppUser[];
};
type OwnedMysterySnapshot = {
  clientId: string;
  mystery: MysteryCache;
  revision: number;
  sharedWith: AppUser[];
};
type IncomingMysteryShare = { id: number; text: string; files?: UploadAsset[] };
type MysterySyncMetadata = { revision: number; fingerprint: string; fields?: Record<MysterySyncField, string> };
type Position = [number, number];
type PolygonCoordinates = Position[][];
type MultiPolygonCoordinates = PolygonCoordinates[];
type BoundaryFeature = {
  type: "Feature";
  properties?: Record<string, unknown> | null;
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: PolygonCoordinates | MultiPolygonCoordinates };
};
type BoundaryFeatureCollection = { type: "FeatureCollection"; features: BoundaryFeature[] };
type TravelPlace = { label: string; latitude: number; longitude: number };
type TravelRecommendation = {
  id: string;
  gcCode: string;
  name: string;
  cacheType: string | null;
  difficulty: number | null;
  terrain: number | null;
  latitude: number;
  longitude: number;
  found: boolean;
  distanceKm: number;
  source: "imported" | "mystery";
};
type TravelSearchResult = {
  mode: "nearby" | "route";
  origin: TravelPlace;
  destination?: TravelPlace;
  route?: { distanceMeters: number; durationSeconds: number };
  recommendations: TravelRecommendation[];
  searchedCacheCount: number;
  poolTruncated: boolean;
  resultsTruncated?: boolean;
  resultLimit: number;
  radiusKm?: number;
};
type TravelPoolSummary = { total: number; found: number; unfound: number; poolTruncated: boolean; types: LocationBucket[] };
type TrackableState = "OWNED" | "DISCOVERED" | "RETRIEVED" | "DROPPED" | "VISITED" | "MISSING";
type MobileTrackable = { id: string; trackingCode: string; name: string; state: TrackableState; lastSeenAt: string | null; lastSeenLocation: string | null; distanceKm: number | null; notes: string | null; stuck: boolean };
type TrackableJourneyPoint = { id: string; trackableId: string; trackingCode: string; name: string; logType: string; loggedAt: string; dateEstimated: boolean; sequence: number; sequenceTotal: number; gcCode: string | null; cacheName: string | null; locationName: string | null; holderName: string | null; latitude: number | null; longitude: number | null; notes: string | null };
type ReferenceExtremeEntry = { gcCode: string; name: string; elevationMeters: number | null; found: boolean };
type ExtremeCachesData = {
  countries: string[];
  selectedCountry: string | null;
  selectedRegion: string | null;
  referenceRegions: string[];
  homeCountry: string | null;
  reference: null | {
    country: string;
    region: string | null;
    extremes: Record<"northernmost" | "southernmost" | "easternmost" | "westernmost" | "highest" | "lowest", ReferenceExtremeEntry>;
  };
};
type ChallengeChecker = { id: string; name: string; gcCode: string | null; description: string | null; rules: Array<Record<string, unknown>>; publicSlug: string | null; publishedAt: string | null; updatedAt: string };
type ChallengeEvidence = { date: string; gcCode: string; name: string };
type ChallengeRuleResult = { label: string; current: number; required: number; passed: boolean; detail: string; evidence: ChallengeEvidence[]; evidenceLimited: boolean };
type ChallengeResult = { passed: boolean; username: string; checkedAt: string; dataUpdatedAt: string | null; proofText: string; rules: ChallengeRuleResult[] };

const MAX_GOOGLE_MAPS_ROUTE_CACHES = MAX_TRAVEL_DIRECTIONS_STOPS;

const HOSTED_API_URL = process.env.EXPO_PUBLIC_API_URL ?? "https://geostats-api.hampusek.com";
const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL ?? (__DEV__ ? "http://10.0.2.2:3001" : HOSTED_API_URL);
const HOSTED_WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "https://geostats.hampusek.com";
const ANDROID_MAP_PROVIDER = Platform.OS === "android" ? PROVIDER_GOOGLE : undefined;
const NATIVE_MAP_AVAILABLE = hasNativeMapSupport(Platform.OS, process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY);
const TOKEN_KEY = "geostats_session";
const OFFLINE_SESSION_KEY = "geostats_offline_identity";
const SERVER_URL_KEY = "geostats_server_url";
const DEFAULT_AUTH_CONFIG: AuthConfig = __DEV__
  ? { mode: "password", providerName: "Home Auth" }
  : { mode: "clerk", providerName: "Clerk" };
const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const defaultTimeZone = "Europe/Stockholm";
const defaultFtfTerms = ["FTF", "first to find"];
const badgeTiers = ["Bronze", "Silver", "Gold", "Platinum", "Ruby", "Sapphire", "Emerald", "Diamond"];
const countryBadgeThresholds = [1, 15, 20, 30, 40, 50, 75, 100];
const badgeTierPalettes = [
  { accent: "#b97545", light: "#e3a373", dark: "#754225", ink: "#10150f" },
  { accent: "#c6ced0", light: "#f3f6f5", dark: "#778284", ink: "#10150f" },
  { accent: "#e5b946", light: "#ffe58b", dark: "#8d6419", ink: "#10150f" },
  { accent: "#dce5df", light: "#ffffff", dark: "#76847c", ink: "#10150f" },
  { accent: "#c94b62", light: "#f58da0", dark: "#762334", ink: "#fff7f8" },
  { accent: "#4d8dc7", light: "#8fc9fa", dark: "#24547d", ink: "#f3f9ff" },
  { accent: "#44b884", light: "#8be0b6", dark: "#1f6949", ink: "#07110b" },
  { accent: "#ccecff", light: "#ffffff", dark: "#5e91aa", ink: "#07110b" }
] as const;
const badgeMarks: Record<string, string> = {
  "long-distance": "🌍", attribute: "🎒", large: "🧰", matrix: "▦", jasmer: "🗓️", diverse: "🧩",
  brainiac: "💡", adventurous: "△", "all-around": "✦", traveling: "🛂", veteran: "🎂",
  traditional: "📍", multi: "⌁", mystery: "?", letterboxer: "✉", earth: "🌐", wherigo: "◉",
  virtual: "👻", photogenic: "📷", event: "☻", environmental: "♻", "mega-social": "🎉",
  "giga-social": "★", "gps-maze": "◈", "odd-sized": "◇", micro: "•", small: "▪", regular: "■",
  rugged: "⛰", ftf: "1st", geocacher: "🏆", calendar: "📅", daily: "✓", busy: "⚡",
  challenge: "🏅", trackable: "🔎", author: "✒", owner: "👑", "favorited-owner": "★", "event-host": "🎤"
};
const ACTIVE_IMPORT_STATUSES = new Set(["UPLOADED", "QUEUED", "PROCESSING"]);
const MAX_NATIVE_MAP_MARKERS = Platform.OS === "android" ? 500 : 1_000;
const COUNTRY_GEOJSON_URL = WORLD_COUNTRY_GEOJSON_URL;
const SWEDEN_REGION_GEOJSON_URL = "https://raw.githubusercontent.com/okfse/sweden-geojson/ff67bcb030d7d09032ae5f443d27130f05fdf1e0/swedish_regions.geojson";
const SWEDEN_COUNTY_GEOJSON_URL = "https://raw.githubusercontent.com/okfse/sweden-geojson/ff67bcb030d7d09032ae5f443d27130f05fdf1e0/swedish_municipalities.geojson";
const GEOBOUNDARIES_BASE_URL =
  "https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/9469f09592ced973a3448cf66b6100b741b64c0d/releaseData/gbOpen";
const SCRATCH_GOOGLE_MAP_STYLE: MapStyleElement[] = [
  { elementType: "geometry", stylers: [{ color: "#9ca7aa" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#26382f" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#cbd2ce" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#64716b" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ color: "#a9b3b0" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "road", stylers: [{ saturation: -100 }, { lightness: 18 }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#879599" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#40524a" }] }
];
type ScratchBoundaryConfig = { source: ScratchBoundarySource; propertyName: string; isDetail: boolean };
const countryCodeCache = new Map<string, Promise<string | null>>();
const countryFlagCodeCache = new Map<string, Promise<string | null>>();
const boundarySupportCache = new Map<string, Promise<boolean>>();
const scratchGeoJsonCache = new Map<string, Promise<BoundaryFeatureCollection>>();

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
  }
}

const screenDetails: Record<ScreenId, { label: string; eyebrow: string; icon: string }> = {
  dashboard: { label: "Home", eyebrow: "Your geocaching overview", icon: "⌂" },
  stats: { label: "Stats", eyebrow: "Patterns and progress", icon: "▥" },
  map: { label: "Map", eyebrow: "Every find in context", icon: "⌖" },
  field: { label: "Field", eyebrow: "Offline trail companion", icon: "🧭" },
  explore: { label: "Explore", eyebrow: "All Geostats tools", icon: "✦" },
  profile: { label: "Profile", eyebrow: "Account settings", icon: "●" },
  scratch: { label: "Scratch Map", eyebrow: "Coverage around the world", icon: "◎" },
  logbook: { label: "Logbook", eyebrow: "Search finds and logs", icon: "≡" },
  goals: { label: "Goals", eyebrow: "Track personal targets", icon: "◎" },
  friends: { label: "Friends", eyebrow: "Compare & group leaderboard", icon: "☺" },
  milestones: { label: "Milestones", eyebrow: "Memorable firsts", icon: "◇" },
  ftf: { label: "First to Find", eyebrow: "Track your FTF history", icon: "⚑" },
  hides: { label: "Owned Caches", eyebrow: "Your hides and finders", icon: "△" },
  trackables: { label: "Trackables", eyebrow: "Keep track of items on the move", icon: "⌁" },
  mysteries: { label: "Mysteries", eyebrow: "Solve and collaborate", icon: "?" },
  travel: { label: "Trip Planner", eyebrow: "Build a caching route", icon: "↗" },
  challenges: { label: "Challenges", eyebrow: "Check challenge caches", icon: "🏅" },
  upload: { label: "Import Data", eyebrow: "Add caches to your archive", icon: "+" },
  imports: { label: "Data hub", eyebrow: "Processing and recent files", icon: "↻" }
};

const primaryScreens: ScreenId[] = ["dashboard", "map", "field", "stats", "explore"];
const exploreGroups: Array<{ title: string; subtitle: string; screens: ScreenId[] }> = [
  { title: "Maps & progress", subtitle: "See where you have cached and what comes next.", screens: ["logbook", "goals", "scratch", "milestones", "ftf", "friends"] },
  { title: "Caching tools", subtitle: "Manage hides, trackables, puzzles, challenges, and upcoming trips.", screens: ["hides", "trackables", "mysteries", "challenges", "travel"] },
  { title: "Data", subtitle: "Keep your archive current and review recent imports.", screens: ["upload", "imports"] }
];

function normalizeServerUrl(value: string) {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_API_URL;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withProtocol);
  if (url.protocol !== "https:" && !isLocalDevelopmentUrl(url)) {
    throw new Error("Use HTTPS for remote API servers. HTTP is only allowed for local development hosts.");
  }
  return url.toString().replace(/\/+$/, "");
}

function normalizeStoredServerUrl(value: string) {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_API_URL;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return new URL(withProtocol).toString().replace(/\/+$/, "");
}

function displayServerHost(value: string) {
  try {
    return new URL(normalizeStoredServerUrl(value)).host || "Not configured";
  } catch {
    return value.trim() || "Not configured";
  }
}

function resolveWebBaseUrl(apiBaseUrl: string) {
  const configured = process.env.EXPO_PUBLIC_WEB_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  if (__DEV__ && !process.env.EXPO_PUBLIC_WEB_URL) {
    try {
      const url = new URL(apiBaseUrl);
      if (url.port === "3001") {
        url.port = "3000";
        return url.origin;
      }
    } catch {
      // Fall through to hosted default below.
    }
  }
  try {
    const url = new URL(apiBaseUrl);
    if (url.hostname.includes("-api.")) {
      return `${url.protocol}//${url.hostname.replace("-api.", ".")}`;
    }
  } catch {
    // Fall through to hosted default below.
  }
  return HOSTED_WEB_URL;
}

function publicChallengeUrl(apiBaseUrl: string, username: string, gcCode: string) {
  return `${resolveWebBaseUrl(apiBaseUrl)}/challenge/${encodeURIComponent(username)}/${encodeURIComponent(gcCode)}`;
}

function isLocalDevelopmentUrl(url: URL) {
  const host = url.hostname.toLowerCase();
  return url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1" || host === "10.0.2.2");
}

function sameOrigin(left: string, right: string) {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
}

function confirmServerChange(currentUrl: string, nextUrl: string): Promise<boolean> {
  if (sameOrigin(currentUrl, nextUrl)) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    Alert.alert(
      "Switch API server?",
      "Your session token is only sent after you sign in again on the new server.",
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Continue", style: "destructive", onPress: () => resolve(true) }
      ]
    );
  });
}

function requireServerUrl(value: string) {
  const normalized = normalizeServerUrl(value);
  if (!normalized) {
    throw new Error("Enter your public API URL before signing in.");
  }
  return normalized;
}

async function apiFetch<T>(baseUrl: string, path: string, token: string | null, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await expoFetch(`${baseUrl}${path}`, { ...options, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: response.statusText }));
    throw new ApiError(body.message ?? "Request failed", response.status, body.code);
  }
  const method = (options.method ?? "GET").toUpperCase();
  if (token && path !== "/imports/preview" && !["GET", "HEAD", "OPTIONS"].includes(method)) invalidateStatsSummary(baseUrl, token);
  return response.json() as Promise<T>;
}

async function apiFetchWithTimeout<T>(baseUrl: string, path: string, token: string, options: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    return await apiFetch<T>(baseUrl, path, token, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

type OfflineIdentity = { user: Session["user"]; baseUrl: string; credentialHash: string };

async function storeOfflineIdentity(baseUrl: string, session: Session, isCurrent: () => boolean) {
  const credentialHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, session.token);
  if (!isCurrent()) return;
  await SecureStore.setItemAsync(OFFLINE_SESSION_KEY, JSON.stringify({ user: session.user, baseUrl, credentialHash }));
}

async function readOfflineIdentity(baseUrl: string, token: string): Promise<Session | null> {
  try {
    const json = await SecureStore.getItemAsync(OFFLINE_SESSION_KEY);
    if (!json) return null;
    const identity = JSON.parse(json) as OfflineIdentity;
    if (identity.baseUrl !== baseUrl || !identity.user?.id || !identity.user.username) return null;
    const credentialHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token);
    return identity.credentialHash === credentialHash ? { user: identity.user, token } : null;
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}`);
  return response.json() as Promise<T>;
}

function text(value: unknown, fallback = "0") {
  if (typeof value === "number") return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(2);
  if (typeof value === "string") return value;
  return fallback;
}

function dateText(value?: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function monthKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function latestTwelveMonths(findsByMonth: CountBucket[] = []) {
  const countByMonth = new Map(findsByMonth.map((bucket) => [bucket.key, bucket.count]));
  const lastKey = findsByMonth.at(-1)?.key ?? monthKey(new Date());
  const [year, month] = lastKey.split("-").map(Number);
  const lastMonth = new Date(Date.UTC(year, month - 1, 1));
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(Date.UTC(lastMonth.getUTCFullYear(), lastMonth.getUTCMonth() + index - 11, 1));
    const key = monthKey(date);
    return { key: `${monthLabels[date.getUTCMonth()]} ${String(date.getUTCFullYear()).slice(2)}`, count: countByMonth.get(key) ?? 0 };
  });
}

function parseOptionalNumber(value: string) {
  const trimmed = value.trim();
  return trimmed ? Number(trimmed) : null;
}

function hasActiveImports(imports: ImportListItem[]) {
  return imports.some((item) => ACTIVE_IMPORT_STATUSES.has(item.status));
}

function newId(prefix = "item") {
  return globalThis.crypto?.randomUUID?.() ?? `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function mysteryFile(apiBaseUrl: string, userId: string) {
  return new File(Paths.document, `geostats-mysteries-${mysteryStorageNamespace(apiBaseUrl, userId)}.json`);
}

function mysteryBackupFile(apiBaseUrl: string, userId: string) {
  return new File(Paths.document, `geostats-mysteries-${mysteryStorageNamespace(apiBaseUrl, userId)}.backup.json`);
}

function mysterySyncFile(apiBaseUrl: string, userId: string) {
  return new File(Paths.document, `geostats-mystery-sync-${mysteryStorageNamespace(apiBaseUrl, userId)}.json`);
}

function snapshotFingerprint(value: string) {
  let first = 2166136261;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 16777619);
    second = Math.imul(second ^ code, 2246822519);
  }
  return `${value.length}:${(first >>> 0).toString(36)}:${(second >>> 0).toString(36)}`;
}

function isStoredMystery(value: unknown): value is MysteryCache {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const cache = value as Partial<MysteryCache>;
  return typeof cache.id === "string" && typeof cache.gcCode === "string" && typeof cache.name === "string";
}

async function readMysteries(apiBaseUrl: string, userId: string) {
  const namespace = mysteryStorageNamespace(apiBaseUrl, userId);
  const file = mysteryFile(apiBaseUrl, userId);
  const backup = mysteryBackupFile(apiBaseUrl, userId);
  if (!file.exists && !backup.exists) return [];
  try {
    const value = await readJsonArrayWithRecovery<MysteryCache>(
      file,
      backup,
      () => new File(Paths.document, `geostats-mysteries-${namespace}-corrupt-${Date.now()}.json`),
      isStoredMystery,
      (message, error) => console.warn(`${message} for ${userId}:`, error),
    );
    return value.filter((cache) => !cache.sharedBy || (typeof cache.sharedBy.id === "string"
      && typeof cache.sharedBy.username === "string" && isSafeMysterySnapshot(cache))).map((cache: MysteryCache) => ({
      ...cache,
      ...normalizeMysteryListing(cache),
      area: cache.area ?? "",
      country: cache.country ?? "",
      status: cache.status === "solving" || cache.status === "solved" || cache.status === "planned" || cache.status === "archived" ? cache.status : "solving",
      statusUpdatedAt: typeof cache.statusUpdatedAt === "string" && Number.isFinite(Date.parse(cache.statusUpdatedAt)) ? cache.statusUpdatedAt : undefined,
      notes: typeof cache.notes === "string" ? cache.notes : "",
      fieldNotes: typeof (cache as Partial<MysteryCache>).fieldNotes === "string" ? (cache as Partial<MysteryCache>).fieldNotes as string : "",
      attempts: Array.isArray(cache.attempts) ? cache.attempts.filter(isSafeMysteryAttempt) : [],
      image: cache.sharedBy ? safeRecipientMysteryImage(cache.image) : cache.image,
      sharedWith: Array.isArray(cache.sharedWith)
        ? cache.sharedWith.filter((user) => typeof user?.id === "string" && typeof user.username === "string")
        : []
    })) as MysteryCache[];
  } catch (error) {
    console.warn(`Could not read mysteries for ${userId}:`, error);
    return [];
  }
}

function writeMysteries(apiBaseUrl: string, userId: string, caches: MysteryCache[]) {
  const json = JSON.stringify(caches);
  const namespace = mysteryStorageNamespace(apiBaseUrl, userId);
  const file = mysteryFile(apiBaseUrl, userId);
  const tmp = new File(Paths.document, `geostats-mysteries-${namespace}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
  try {
    replaceJsonFile(file, tmp, mysteryBackupFile(apiBaseUrl, userId), json, isStoredMystery);
    return true;
  } catch (error) {
    console.warn(`Failed to write mysteries for ${userId}:`, error);
    return false;
  }
}

async function readMysterySyncMetadata(apiBaseUrl: string, userId: string) {
  const file = mysterySyncFile(apiBaseUrl, userId);
  if (!file.exists) return new Map<string, MysterySyncMetadata>();
  try {
    const value = JSON.parse(await file.text()) as Record<string, MysterySyncMetadata>;
    return new Map(Object.entries(value).filter((entry): entry is [string, MysterySyncMetadata] => {
      const [cacheId, metadata] = entry;
      return Boolean(cacheId) && Number.isSafeInteger(metadata?.revision) && metadata.revision >= 0 && typeof metadata.fingerprint === "string";
    }));
  } catch (error) {
    console.warn(`Corrupt mystery sync metadata for ${userId}:`, error);
    return new Map<string, MysterySyncMetadata>();
  }
}

async function writeMysterySyncMetadata(apiBaseUrl: string, userId: string, metadata: Map<string, MysterySyncMetadata>) {
  try {
    mysterySyncFile(apiBaseUrl, userId).write(JSON.stringify(Object.fromEntries(metadata)));
  } catch (error) {
    console.warn(`Failed to write mystery sync metadata for ${userId}:`, error);
  }
}

function mysteryLocation(cache: MysteryCache) {
  return [cache.locality, cache.area, cache.county, cache.region, cache.country]
    .map((value) => value?.replace(/\s+/g, " ").trim() ?? "")
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .join(", ");
}

function inputCoordinate(attempt: CoordinateAttempt) {
  return Number.isFinite(attempt.latitude) && Number.isFinite(attempt.longitude)
    ? { latitude: attempt.latitude!, longitude: attempt.longitude! }
    : null;
}

function revealedCoordinate(attempt: CoordinateAttempt) {
  return Number.isFinite(attempt.finalLatitude) && Number.isFinite(attempt.finalLongitude)
    ? { latitude: attempt.finalLatitude!, longitude: attempt.finalLongitude! }
    : null;
}

function finalCoordinate(cache: MysteryCache) {
  return mysteryFinalCoordinate(cache.attempts);
}

function escapeMarkup(value: unknown) {
  return String(value ?? "").replace(/[<>&"']/g, (character) => (
    { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[character] ?? character
  ));
}

function attemptLabel(attempt: CoordinateAttempt) {
  if (attempt.kind === "keyword" || attempt.kind === "approach") return attempt.answer?.trim() || (attempt.kind === "approach" ? "Approach" : "Keyword");
  const coordinate = inputCoordinate(attempt);
  return coordinate ? `${coordinate.latitude.toFixed(5)}, ${coordinate.longitude.toFixed(5)}` : "Invalid coordinate attempt";
}

function shareableMystery(cache: MysteryCache) {
  const { sharedBy: _sharedBy, sharedWorkspaceId: _workspace, syncConflicts: _syncConflicts, ...mystery } = cache;
  return mystery;
}

function mixColor(start: string, end: string, amount: number) {
  const normalized = Math.max(0, Math.min(1, amount));
  const startRgb = start.match(/\w\w/g)?.map((part) => Number.parseInt(part, 16)) ?? [0, 0, 0];
  const endRgb = end.match(/\w\w/g)?.map((part) => Number.parseInt(part, 16)) ?? [0, 0, 0];
  const mixed = startRgb.map((channel, index) => Math.round(channel + ((endRgb[index] ?? channel) - channel) * normalized));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function scratchColor(count: number, max: number) {
  if (count <= 0 || max <= 0) return "#263c2d";
  const intensity = Math.log1p(count) / Math.log1p(max);
  return mixColor("#dce88d", "#1f6f3b", intensity);
}

function scratchPolygonFill(count: number, max: number) {
  // The web map keeps untouched areas visible as a pale scratch layer instead
  // of exposing the ordinary basemap through them.
  return count > 0 ? `${scratchColor(count, max)}cc` : "#edf4e81a";
}

function countForBucket(buckets: CountBucket[] | undefined, names: string[]) {
  const normalized = new Set(names.map((name) => name.toLowerCase()));
  return (buckets ?? []).reduce((sum, bucket) => normalized.has(bucket.key.toLowerCase()) ? sum + bucket.count : sum, 0);
}

function uniqueDifficultyTerrain(cells: Array<{ difficulty: number; terrain: number }> | undefined) {
  return new Set((cells ?? []).map((cell) => `${cell.difficulty}/${cell.terrain}`)).size;
}

function countDifficultyTerrain(cells: Array<{ difficulty: number; terrain: number; count: number }> | undefined, difficulty?: number, terrain?: number) {
  return (cells ?? []).reduce((sum, cell) => {
    const matchesDifficulty = difficulty == null || cell.difficulty === difficulty;
    const matchesTerrain = terrain == null || cell.terrain === terrain;
    return matchesDifficulty && matchesTerrain ? sum + cell.count : sum;
  }, 0);
}

type MobileBadge = { id: string; name: string; metric: string; current: number | null; thresholds: number[] };

function mobileBadges(stats: any): MobileBadge[] {
  const typeBuckets = stats.cacheTypes ?? [];
  const sizeBuckets = stats.sizes ?? [];
  const difficultyTerrain = stats.difficultyTerrain ?? [];
  const achievementStats = stats.achievementStats ?? {};
  const distanceStats = stats.distanceStats ?? {};
  return [
    { id: "long-distance", name: "The Long-Distance Cacher", metric: "Farthest cache from home", current: achievementStats.maxDistanceKm ?? distanceStats.maxDistanceKm ?? null, thresholds: [1000, 1200, 1500, 2000, 2900, 4200, 6400, 10000] },
    { id: "attribute", name: "The Attribute Cacher", metric: "Distinct attributes", current: achievementStats.distinctAttributes ?? null, thresholds: [50, 70, 82, 88, 94, 100, 105, 108] },
    { id: "diverse", name: "The Diverse Cacher", metric: "Distinct cache types in a day", current: achievementStats.maxCacheTypesInDay ?? null, thresholds: [3, 4, 6, 7, 8, 9, 10, 11] },
    { id: "geocacher", name: "The Geocacher", metric: "Total finds", current: stats.totalFinds ?? 0, thresholds: [500, 1000, 2000, 3000, 5000, 8000, 12000, 18000] },
    { id: "calendar", name: "The Calendar Cacher", metric: "Calendar days", current: stats.foundDateMatrix?.length ?? 0, thresholds: [90, 150, 220, 280, 330, 350, 365, 366] },
    { id: "busy", name: "The Busy Cacher", metric: "Best day", current: stats.summaryNumbers?.bestDay?.count ?? 0, thresholds: [20, 30, 50, 80, 120, 180, 270, 400] },
    { id: "daily", name: "The Daily Cacher", metric: "Longest streak", current: stats.streaks?.longest ?? 0, thresholds: [7, 14, 30, 60, 122, 183, 274, 365] },
    { id: "matrix", name: "The Matrix Cacher", metric: "D/T combinations", current: Math.max(stats.wayTo81?.length ?? 0, uniqueDifficultyTerrain(difficultyTerrain)), thresholds: [25, 35, 50, 60, 70, 78, 80, 81] },
    { id: "jasmer", name: "The Jasmer Cacher", metric: "Hidden months", current: stats.hiddenMonthMatrix?.length ?? 0, thresholds: [36, 72, 144, 216, 283, 298, 308, 313] },
    { id: "traveling", name: "The Traveling Cacher", metric: "Countries", current: stats.countries?.length ?? 0, thresholds: [2, 3, 5, 8, 12, 18, 25, 35] },
    { id: "veteran", name: "The Caching Veteran", metric: "Caching years", current: stats.findsByYear?.length ?? 0, thresholds: [2, 3, 4, 5, 6, 7, 8, 10] },
    { id: "traditional", name: "The Traditional Cacher", metric: "Traditional caches", current: countForBucket(typeBuckets, ["traditional cache", "traditional"]), thresholds: [400, 1000, 2000, 3000, 5000, 7000, 10000, 14000] },
    { id: "multi", name: "The Multi Cacher", metric: "Multi caches", current: countForBucket(typeBuckets, ["multi-cache", "multi cache", "multi"]), thresholds: [50, 100, 200, 300, 500, 800, 1000, 1200] },
    { id: "mystery", name: "The Mysterious Cacher", metric: "Mystery caches", current: countForBucket(typeBuckets, ["mystery cache", "unknown cache", "mystery/unknown cache", "mystery"]), thresholds: [50, 100, 200, 300, 500, 800, 1200, 1800] },
    { id: "letterboxer", name: "The Letterboxer", metric: "Letterbox Hybrid caches", current: countForBucket(typeBuckets, ["letterbox hybrid", "letterbox"]), thresholds: [5, 6, 7, 8, 10, 15, 25, 50] },
    { id: "earth", name: "The Earth Cacher", metric: "EarthCaches", current: countForBucket(typeBuckets, ["earthcache", "earth cache"]), thresholds: [5, 10, 20, 30, 50, 80, 120, 180] },
    { id: "wherigo", name: "The Wherigo Cacher", metric: "Wherigo caches", current: countForBucket(typeBuckets, ["wherigo cache", "wherigo"]), thresholds: [2, 3, 5, 10, 15, 25, 40, 60] },
    { id: "virtual", name: "The Virtual Cacher", metric: "Virtual caches", current: countForBucket(typeBuckets, ["virtual cache", "virtual"]), thresholds: [5, 10, 20, 30, 50, 80, 120, 180] },
    { id: "photogenic", name: "The Photogenic Cacher", metric: "Webcam caches", current: countForBucket(typeBuckets, ["webcam cache", "webcam"]), thresholds: [2, 3, 5, 8, 12, 18, 25, 40] },
    { id: "event", name: "The Social Cacher", metric: "Event caches", current: countForBucket(typeBuckets, ["event cache", "event"]), thresholds: [5, 10, 20, 30, 50, 80, 120, 180] },
    { id: "environmental", name: "The Environmental Cacher", metric: "CITO events", current: countForBucket(typeBuckets, ["cache in trash out event", "cito event", "cito"]), thresholds: [2, 3, 4, 5, 6, 8, 10, 12] },
    { id: "mega-social", name: "The Mega Social Cacher", metric: "Mega Event caches", current: countForBucket(typeBuckets, ["mega-event cache", "mega event cache", "mega"]), thresholds: [1, 2, 3, 4, 5, 6, 8, 10] },
    { id: "giga-social", name: "The Giga Social Cacher", metric: "Giga Event caches", current: countForBucket(typeBuckets, ["giga-event cache", "giga event cache", "giga"]), thresholds: [1, 2, 3, 4, 5, 6, 7, 8] },
    { id: "gps-maze", name: "The GPS Maze Cacher", metric: "GPS Maze caches", current: countForBucket(typeBuckets, ["gps adventures exhibit", "gps maze exhibit", "gps maze"]), thresholds: [1, 2, 3, 4, 5, 6, 7, 8] },
    { id: "challenge", name: "The Achiever", metric: "Challenge caches", current: countForBucket(typeBuckets, ["challenge cache", "challenge"]), thresholds: [5, 20, 40, 80, 150, 225, 350, 500] },
    { id: "odd-sized", name: "The Odd-sized Cacher", metric: "Other/Unknown size caches", current: countForBucket(sizeBuckets, ["other", "not chosen", "unknown", "other/unknown"]), thresholds: [75, 125, 200, 300, 450, 600, 800, 1200] },
    { id: "micro", name: "The Micro Cacher", metric: "Micro caches", current: countForBucket(sizeBuckets, ["micro"]), thresholds: [200, 300, 500, 800, 1200, 1800, 3000, 4500] },
    { id: "small", name: "The Small Cacher", metric: "Small caches", current: countForBucket(sizeBuckets, ["small"]), thresholds: [150, 200, 300, 500, 800, 1200, 1800, 3000] },
    { id: "regular", name: "The Regular Cacher", metric: "Regular caches", current: countForBucket(sizeBuckets, ["regular"]), thresholds: [100, 150, 225, 350, 550, 800, 1200, 1600] },
    { id: "large", name: "The Large Cacher", metric: "Large caches", current: countForBucket(sizeBuckets, ["large"]), thresholds: [3, 10, 20, 40, 60, 80, 120, 180] },
    { id: "brainiac", name: "The Brainiac", metric: "D5 finds", current: countDifficultyTerrain(difficultyTerrain, 5), thresholds: [2, 4, 6, 10, 15, 30, 50, 100] },
    { id: "adventurous", name: "The Adventurous Cacher", metric: "D5/T5 finds", current: countDifficultyTerrain(difficultyTerrain, 5, 5), thresholds: [1, 2, 3, 5, 8, 12, 18, 30] },
    { id: "rugged", name: "The Rugged Cacher", metric: "T5 finds", current: countDifficultyTerrain(difficultyTerrain, undefined, 5), thresholds: [5, 10, 20, 30, 50, 70, 100, 150] },
    { id: "all-around", name: "The All Around Cacher", metric: "Bearing degrees", current: distanceStats.bearingBuckets?.filter((bucket: PercentBucket) => bucket.count > 0).length ?? 0, thresholds: [90, 120, 180, 270, 300, 330, 350, 360] },
    { id: "ftf", name: "The FTF Addict", metric: "First-to-Finds", current: stats.ftfStats?.total ?? 0, thresholds: [15, 20, 30, 50, 80, 120, 180, 300] },
    { id: "trackable", name: "The Trackable Lover", metric: "Discovered Trackables", current: stats.trackableCount ?? null, thresholds: [50, 100, 200, 300, 500, 800, 1200, 1800] },
    { id: "author", name: "The Author", metric: "Long logs written", current: achievementStats.longLogsWritten ?? null, thresholds: [30, 40, 50, 60, 70, 80, 90, 100] },
    { id: "owner", name: "The Cache Owner", metric: "Hidden caches", current: stats.hideStats?.totalHides ?? 0, thresholds: [10, 15, 20, 30, 50, 80, 120, 200] },
    { id: "favorited-owner", name: "The Favorited Owner", metric: "Favorite points received", current: stats.hideStats?.totalFavoritePoints ?? 0, thresholds: [25, 40, 60, 90, 150, 210, 320, 500] },
    { id: "event-host", name: "The Event Host", metric: "Hosted event caches", current: achievementStats.hostedEventCaches ?? stats.hideStats?.hostedEventCaches ?? null, thresholds: [1, 2, 3, 5, 8, 12, 18, 30] }
  ];
}

function achievedIndex(badge: { current: number | null; thresholds: number[] }) {
  if (badge.current == null) return -1;
  return badge.thresholds.reduce((latest, threshold, index) => badge.current! >= threshold ? index : latest, -1);
}

function remainingForBadge(badge: MobileBadge) {
  if (badge.current == null) return "Needs data";
  const next = badge.thresholds[achievedIndex(badge) + 1];
  return next == null ? "Done" : String(Math.max(0, Math.ceil(next - badge.current)));
}

function getCacheTypeColor(cacheType?: string | null, isOwnHide?: boolean) {
  if (isOwnHide) return "#64d2a4";
  const normalized = cacheType?.toLowerCase() ?? "";
  if (normalized.includes("traditional")) return "#4ec878";
  if (normalized.includes("multi")) return "#f3b34d";
  if (normalized.includes("mystery") || normalized.includes("unknown")) return "#7ca8ff";
  if (normalized.includes("earth")) return "#c4975a";
  if (normalized.includes("event")) return "#ff8db3";
  if (normalized.includes("virtual")) return "#9dd8ff";
  return "#f3b34d";
}

function validMapPoints(points: CachePoint[]) {
  return points.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
}

function regionForPoints(points: CachePoint[]): Region {
  const visible = validMapPoints(points);
  if (visible.length === 0) {
    return { latitude: 59.3293, longitude: 18.0686, latitudeDelta: 18, longitudeDelta: 18 };
  }
  const latitudes = visible.map((point) => point.latitude);
  const longitudes = visible.map((point) => point.longitude);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLng = Math.min(...longitudes);
  const maxLng = Math.max(...longitudes);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(0.08, (maxLat - minLat) * 1.35),
    longitudeDelta: Math.max(0.08, (maxLng - minLng) * 1.35)
  };
}

function regionForScratch(level: ScratchLevel, boundaryData: BoundaryFeatureCollection | null): Region {
  if (level === "countries" || !boundaryData) {
    return SCRATCH_WORLD_REGION;
  }

  const positions = boundaryData.features.flatMap((feature) => {
    const polygons = feature.geometry.type === "Polygon"
      ? [feature.geometry.coordinates as PolygonCoordinates]
      : feature.geometry.coordinates as MultiPolygonCoordinates;
    return polygons.flatMap((polygon) => polygon[0] ?? []);
  });
  if (positions.length === 0) {
    return SCRATCH_WORLD_REGION;
  }

  let minLatitude = Infinity;
  let maxLatitude = -Infinity;
  let minLongitude = Infinity;
  let maxLongitude = -Infinity;
  positions.forEach(([longitude, latitude]) => {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    minLatitude = Math.min(minLatitude, latitude);
    maxLatitude = Math.max(maxLatitude, latitude);
    minLongitude = Math.min(minLongitude, longitude);
    maxLongitude = Math.max(maxLongitude, longitude);
  });
  if (![minLatitude, maxLatitude, minLongitude, maxLongitude].every(Number.isFinite)) {
    return { latitude: 24, longitude: 11, latitudeDelta: 140, longitudeDelta: 170 };
  }
  return {
    latitude: (minLatitude + maxLatitude) / 2,
    longitude: (minLongitude + maxLongitude) / 2,
    latitudeDelta: Math.max(0.2, (maxLatitude - minLatitude) * 1.2),
    longitudeDelta: Math.max(0.2, (maxLongitude - minLongitude) * 1.2)
  };
}

function geoBoundariesUrl(countryCode: string, boundaryLevel: "ADM1" | "ADM2") {
  return `${GEOBOUNDARIES_BASE_URL}/${countryCode}/${boundaryLevel}/geoBoundaries-${countryCode}-${boundaryLevel}_simplified.geojson`;
}

function boundaryFileExists(url: string) {
  const cached = boundarySupportCache.get(url);
  if (cached) return cached;

  const request = fetch(url, { method: "HEAD" })
    .then((response) => {
      if (response.ok) return true;
      if (response.status !== 404 && response.status !== 410) boundarySupportCache.delete(url);
      return false;
    })
    .catch(() => {
      boundarySupportCache.delete(url);
      return false;
    });
  boundarySupportCache.set(url, request);
  return request;
}

function loadScratchGeoJson(source: ScratchBoundarySource): Promise<BoundaryFeatureCollection> {
  if (typeof source !== "string") return source.load();
  const url = source;
  const cached = scratchGeoJsonCache.get(url);
  if (cached) return cached;

  const request = fetchJson<BoundaryFeatureCollection>(url)
    .then((geoJson) => url === COUNTRY_GEOJSON_URL
      ? { ...geoJson, features: splitWorldTerritories(geoJson.features) }
      : geoJson)
    .catch((error: unknown) => {
      scratchGeoJsonCache.delete(url);
      throw error;
    });
  scratchGeoJsonCache.set(url, request);
  return request;
}

async function countryCodeForScratch(countryName: string) {
  const territory = worldTerritory(countryName);
  if (territory) return territory.alpha3;
  const key = countryNameKey(countryName);
  const cached = countryCodeCache.get(key);
  if (cached) return cached;

  const request = loadScratchGeoJson(COUNTRY_GEOJSON_URL)
    .then((geoJson) => {
      const override = countryCodeOverride(countryName)?.alpha3;
      if (override) return override;

      const feature = geoJson.features.find((candidate) =>
        countryNameKey(String(candidate.properties?.name ?? "")) === key
      );
      const countryCode = String(feature?.properties?.["ISO3166-1-Alpha-3"] ?? "").trim();
      return /^[A-Z]{3}$/.test(countryCode) ? countryCode : null;
    })
    .catch(() => {
      countryCodeCache.delete(key);
      return null;
    });
  countryCodeCache.set(key, request);
  return request;
}

async function boundaryConfigForLevel(level: ScratchLevel, selectedCountry?: string | null): Promise<ScratchBoundaryConfig> {
  if (level === "countries" || !selectedCountry) {
    return { source: COUNTRY_GEOJSON_URL, propertyName: "name", isDetail: false };
  }
  if (selectedCountry === "Sweden" && level === "regions") {
    return { source: SWEDEN_REGION_GEOJSON_URL, propertyName: "name", isDetail: true };
  }
  if (selectedCountry === "Sweden" && level === "counties") {
    return { source: SWEDEN_COUNTY_GEOJSON_URL, propertyName: "kom_namn", isDetail: true };
  }

  const isTurkey = isTurkeyScratchCountry(selectedCountry);
  if (isTurkey && level === "regions") {
    return { source: TURKEY_REGION_BOUNDARY_SOURCE, propertyName: "name", isDetail: true };
  }

  const countryCode = isTurkey ? "TUR" : await countryCodeForScratch(selectedCountry);
  if (!countryCode) {
    return { source: COUNTRY_GEOJSON_URL, propertyName: "name", isDetail: false };
  }
  const url = geoBoundariesUrl(countryCode, isTurkey || level === "regions" ? "ADM1" : "ADM2");
  return (await boundaryFileExists(url))
    ? { source: url, propertyName: "shapeName", isDetail: true }
    : { source: COUNTRY_GEOJSON_URL, propertyName: "name", isDetail: false };
}

function sampledRing(ring: Position[], maxPoints = 350) {
  const valid = ring.filter(([longitude, latitude]) =>
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
  if (valid.length <= maxPoints) return valid;
  const step = Math.ceil(valid.length / maxPoints);
  const sampled = valid.filter((_, index) => index % step === 0);
  const last = valid.at(-1);
  if (last && sampled.at(-1) !== last) sampled.push(last);
  return sampled;
}

function polygonOuterRings(feature: BoundaryFeature, maxPoints = 350) {
  const polygons = feature.geometry.type === "Polygon"
    ? [feature.geometry.coordinates as PolygonCoordinates]
    : feature.geometry.coordinates as MultiPolygonCoordinates;
  return polygons
    .map((polygon) => polygon[0] ?? [])
    .map((ring) => sampledRing(ring, maxPoints))
    .filter((ring) => ring.length >= 4)
    .map((ring) => ring.map(([longitude, latitude]) => ({ latitude, longitude })));
}

function scratchRingArea(coordinates: Array<{ latitude: number; longitude: number }>) {
  if (coordinates.length === 0) return 0;
  let minLatitude = Infinity;
  let maxLatitude = -Infinity;
  let minLongitude = Infinity;
  let maxLongitude = -Infinity;
  for (const coordinate of coordinates) {
    minLatitude = Math.min(minLatitude, coordinate.latitude);
    maxLatitude = Math.max(maxLatitude, coordinate.latitude);
    minLongitude = Math.min(minLongitude, coordinate.longitude);
    maxLongitude = Math.max(maxLongitude, coordinate.longitude);
  }
  return (maxLatitude - minLatitude) * (maxLongitude - minLongitude);
}

function pointInRing(longitude: number, latitude: number, ring: Position[]) {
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
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInPolygon(longitude: number, latitude: number, polygon: PolygonCoordinates) {
  const [outerRing, ...holes] = polygon;
  if (!outerRing || !pointInRing(longitude, latitude, outerRing)) return false;
  return !holes.some((hole) => pointInRing(longitude, latitude, hole));
}

function pointInFeature(longitude: number, latitude: number, feature: BoundaryFeature) {
  const polygons = feature.geometry.type === "Polygon"
    ? [feature.geometry.coordinates as PolygonCoordinates]
    : feature.geometry.coordinates as MultiPolygonCoordinates;
  return polygons.some((polygon) => pointInPolygon(longitude, latitude, polygon));
}

async function deriveBucketsFromBoundaries(points: CachePoint[], source: ScratchBoundarySource, propertyName: string) {
  const geoJson = await loadScratchGeoJson(source);
  const counts = new Map<string, number>();
  for (const point of validMapPoints(points)) {
    const feature = geoJson.features.find((candidate) => pointInFeature(point.longitude, point.latitude, candidate));
    const name = String(feature?.properties?.[propertyName] ?? "").trim();
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function scratchBucketsForLevel(countries: any[], activeCountry: any, level: ScratchLevel) {
  if (level === "countries") return countries;
  return level === "regions" ? activeCountry?.regions ?? [] : activeCountry?.counties ?? [];
}

function useApi<T>(baseUrl: string, token: string, path: string, fallback: T) {
  const requestKey = `${baseUrl.length}:${baseUrl}|${path.length}:${path}|${token.length}:${token}`;
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  const identityRef = useRef({ key: requestKey, generation: 0 });
  if (identityRef.current.key !== requestKey) {
    identityRef.current = { key: requestKey, generation: identityRef.current.generation + 1 };
  }
  const mountedRef = useRef(true);
  const requestSequenceRef = useRef(0);
  const [state, setState] = useState<{ key: string; data: T; loading: boolean; error: string | null }>(() => ({
    key: requestKey,
    data: fallback,
    loading: true,
    error: null
  }));

  const refresh = useMemo(() => async () => {
    const requestGeneration = identityRef.current.generation;
    const requestKeyAtStart = requestKey;
    const requestSequence = requestSequenceRef.current + 1;
    requestSequenceRef.current = requestSequence;
    const isCurrent = () => mountedRef.current && identityRef.current.key === requestKeyAtStart && identityRef.current.generation === requestGeneration && requestSequenceRef.current === requestSequence;
    if (!isCurrent()) return;
    setState((current) => current.key === requestKeyAtStart
      ? { ...current, loading: true, error: null }
      : { key: requestKeyAtStart, data: fallbackRef.current, loading: true, error: null });
    try {
      const next = await apiFetch<T>(baseUrl, path, token);
      if (!isCurrent()) return;
      setState({ key: requestKeyAtStart, data: next, loading: false, error: null });
    } catch (err) {
      if (!isCurrent()) return;
      setState((current) => ({
        key: requestKeyAtStart,
        data: current.key === requestKeyAtStart ? current.data : fallbackRef.current,
        loading: false,
        error: err instanceof Error ? err.message : "Could not load data"
      }));
    }
  }, [baseUrl, path, requestKey, token]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      identityRef.current = { key: identityRef.current.key, generation: identityRef.current.generation + 1 };
      requestSequenceRef.current += 1;
    };
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const visible = state.key === requestKey
    ? state
    : { key: requestKey, data: fallback, loading: true, error: null };
  return { data: visible.data, loading: visible.loading, error: visible.error, refresh };
}

function useStatsSummary(baseUrl: string, token: string) {
  const key = statsSummaryCacheKey(baseUrl, token);
  const cached = getStatsSummaryCache<{ stats: any }>(key);
  const identityRef = useRef({ key, generation: 0 });
  if (identityRef.current.key !== key) {
    identityRef.current = { key, generation: identityRef.current.generation + 1 };
  }
  const mountedRef = useRef(true);
  const [state, setState] = useState<{ key: string; data: { stats: any }; loading: boolean; error: string | null }>(() => ({
    key,
    data: cached?.data ?? { stats: {} },
    loading: !cached,
    error: null
  }));

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      identityRef.current = { key: identityRef.current.key, generation: identityRef.current.generation + 1 };
    };
  }, []);

  useEffect(() => {
    let active = true;
    const hookGeneration = identityRef.current.generation;
    const isCurrent = () => active && mountedRef.current && identityRef.current.key === key && identityRef.current.generation === hookGeneration;
    async function load(force = false) {
      if (!isCurrent()) return;
      const visible = getStatsSummaryCache<{ stats: any }>(key);
      if (visible) {
        setState({ key, data: visible.data, loading: false, error: null });
      } else {
        setState((current) => ({ key, data: current.key === key ? current.data : { stats: {} }, loading: true, error: null }));
      }
      const cacheGeneration = getStatsSummaryCacheGeneration(key);
      try {
        const next = await requestStatsSummary(key, () => apiFetch<{ stats: any }>(baseUrl, "/stats/summary", token), { force });
        if (!isCurrent() || getStatsSummaryCacheGeneration(key) !== cacheGeneration) return;
        setState({ key, data: next, loading: false, error: null });
      } catch (err) {
        if (!isCurrent() || getStatsSummaryCacheGeneration(key) !== cacheGeneration) return;
        setState((current) => ({ key, data: current.key === key ? current.data : { stats: {} }, loading: false, error: err instanceof Error ? err.message : "Could not load data" }));
      }
    }

    const unsubscribe = subscribeStatsSummaryCache(key, (event: StatsSummaryCacheEvent) => {
      if (!isCurrent()) return;
      if (event.type === "set") {
        const next = getStatsSummaryCache<{ stats: any }>(key);
        if (next) setState({ key, data: next.data, loading: false, error: null });
        return;
      }
      void load(true);
    });
    void load();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [baseUrl, key, token]);

  const refresh = useMemo(() => async () => {
    const hookGeneration = identityRef.current.generation;
    const isCurrent = () => mountedRef.current && identityRef.current.key === key && identityRef.current.generation === hookGeneration;
    if (!isCurrent()) return undefined;
    const cacheGeneration = getStatsSummaryCacheGeneration(key);
    try {
      const next = await requestStatsSummary(key, () => apiFetch<{ stats: any }>(baseUrl, "/stats/summary", token), { force: true });
      if (!isCurrent() || getStatsSummaryCacheGeneration(key) !== cacheGeneration) return undefined;
      setState({ key, data: next, loading: false, error: null });
      return next;
    } catch (err) {
      if (!isCurrent() || getStatsSummaryCacheGeneration(key) !== cacheGeneration) return undefined;
      setState((current) => ({ key, data: current.key === key ? current.data : { stats: {} }, loading: false, error: err instanceof Error ? err.message : "Could not load data" }));
      throw err;
    }
  }, [baseUrl, key, token]);

  const visible = state.key === key
    ? state
    : { key, data: cached?.data ?? { stats: {} }, loading: !cached, error: null };
  return { data: visible.data, loading: visible.loading, error: visible.error, refresh };
}

function useImports(baseUrl: string, token: string) {
  const result = useApi<{ imports: ImportListItem[] }>(baseUrl, token, "/imports", { imports: [] });
  useEffect(() => {
    const scope = importStatusScopeKey(baseUrl, token);
    if (observeImportStatuses(scope, result.data.imports)) invalidateStatsSummary(baseUrl, token);
  }, [baseUrl, result.data.imports, token]);
  return result;
}

function ClerkAuthButton({
  mode,
  serverUrl,
  saveServerUrl,
  onSession,
  onMessage
}: {
  mode: "login" | "register";
  serverUrl: string | null;
  saveServerUrl: () => Promise<string | null>;
  onSession: (session: Session, baseUrl: string) => void;
  onMessage: (message: string | null) => void;
}) {
  const { sessionId } = useAuth();
  const clerk = useClerk();
  const { startHostedAuth } = useHostedAuth();
  const [pendingMigration, setPendingMigration] = useState<string | null>(null);
  const [migrationPassword, setMigrationPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setMigrationPassword("");
  }, [sessionId]);

  async function exchange(baseUrl: string, expectedSessionId: string, password?: string) {
    const session = clerk.session;
    const isCurrent = () => mounted.current && baseUrl === serverUrl && clerk.session?.id === expectedSessionId;
    try {
      if (!session || !isCurrent()) return;
      const token = await session.getToken();
      if (!isCurrent()) return;
      if (!token) {
        onMessage("Clerk did not return a session token.");
        return;
      }

      const data = await apiFetch<Session>(baseUrl, "/auth/mobile/clerk", token, {
        method: "POST",
        ...(password === undefined ? {} : {
          body: JSON.stringify({ migrationPassword: password }),
          redirect: "error"
        })
      });
      if (!isCurrent()) return;
      await SecureStore.setItemAsync(TOKEN_KEY, data.token);
      if (isCurrent()) onSession(data, baseUrl);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof ApiError && error.code === "CLERK_MIGRATION_REQUIRED") {
        setPendingMigration(expectedSessionId);
        onMessage(password === undefined ? null : error.message);
      } else {
        onMessage(password === undefined ? "Could not sign in with Clerk." : "Could not link your account. Try again.");
      }
    }
  }

  function runAuthAction(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    void action().catch(() => {
      if (mounted.current) onMessage("Could not sign in with Clerk. Try again.");
    }).finally(() => {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    });
  }

  async function continueWithClerk() {
    onMessage("Opening Clerk...");
    const nextUrl = await saveServerUrl();
    if (!mounted.current || !nextUrl || nextUrl !== serverUrl) return;

    const result = await startHostedAuth({ mode: mode === "login" ? "sign-in" : "sign-up" });
    if (!mounted.current) return;
    if (!result.createdSessionId) {
      onMessage("Clerk sign-in was cancelled.");
      return;
    }
    if (clerk.session?.id !== result.createdSessionId) {
      onMessage("Clerk did not activate the new session. Try signing in again.");
      return;
    }
    await exchange(nextUrl, result.createdSessionId);
  }

  if (pendingMigration && pendingMigration === sessionId && serverUrl) {
    const expectedSessionId = pendingMigration;
    const expectedServerUrl = serverUrl;
    return (
      <>
        <Text style={styles.muted}>Enter the password you used for Geostats before moving to Clerk.</Text>
        <Field
          label="Previous Geostats password"
          accessibilityLabel="Previous Geostats password"
          value={migrationPassword}
          onChangeText={setMigrationPassword}
          editable={!busy}
          secureTextEntry
          autoComplete="off"
        />
        <PrimaryButton label={busy ? "Linking..." : "Link account"} disabled={busy} onPress={() => runAuthAction(async () => {
          const password = migrationPassword;
          setMigrationPassword("");
          onMessage(null);
          await exchange(expectedServerUrl, expectedSessionId, password);
        })} />
        <SecondaryButton label="Cancel" disabled={busy} onPress={() => {
          setMigrationPassword("");
          setPendingMigration(null);
          onMessage(null);
        }} />
      </>
    );
  }

  return (
    <>
      <PrimaryButton label={`${mode === "login" ? "Sign in" : "Register"} with Clerk`} disabled={busy} onPress={() => runAuthAction(continueWithClerk)} />
      <Text style={styles.authAlternative}>Your account is managed by Clerk.</Text>
    </>
  );
}

function AuthScreen({ apiBaseUrl, onApiBaseUrlChange, onSession }: { apiBaseUrl: string; onApiBaseUrlChange: (value: string) => void; onSession: (session: Session, baseUrl: string) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [serverUrl, setServerUrl] = useState(apiBaseUrl);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [editingServer, setEditingServer] = useState(!apiBaseUrl);
  const [serverProbe, setServerProbe] = useState<ServerProbeState>({ url: null, status: "checking", config: DEFAULT_AUTH_CONFIG });
  const serverProbeId = useRef(0);
  const normalizedServerUrl = useMemo(() => {
    try {
      return normalizeServerUrl(serverUrl);
    } catch {
      return null;
    }
  }, [serverUrl]);
  const serverProbeMatches = serverProbe.url === normalizedServerUrl;
  const serverStatus = serverProbeMatches ? serverProbe.status : normalizedServerUrl ? "checking" : "unreachable";
  const config = serverProbeMatches && serverProbe.status === "connected" ? serverProbe.config : DEFAULT_AUTH_CONFIG;
  const clerkPublishableKey = config.mode === "clerk" ? config.clerkPublishableKey?.trim() : undefined;
  useEffect(() => {
    const probeId = ++serverProbeId.current;
    const controller = new AbortController();
    if (!normalizedServerUrl) {
      setServerProbe({ url: null, status: "unreachable", config: DEFAULT_AUTH_CONFIG });
      return () => {
        if (serverProbeId.current === probeId) serverProbeId.current += 1;
      };
    }
    setServerProbe({ url: normalizedServerUrl, status: "checking", config: DEFAULT_AUTH_CONFIG });
    const timeout = setTimeout(() => {
      void apiFetch<AuthConfig>(normalizedServerUrl, "/auth/config", null, { signal: controller.signal })
        .then((nextConfig) => {
          if (serverProbeId.current !== probeId || controller.signal.aborted) return;
          setServerProbe({ url: normalizedServerUrl, status: "connected", config: nextConfig });
        })
        .catch(() => {
          if (serverProbeId.current !== probeId || controller.signal.aborted) return;
          setServerProbe({ url: normalizedServerUrl, status: "unreachable", config: DEFAULT_AUTH_CONFIG });
        });
    }, 350);
    return () => {
      clearTimeout(timeout);
      controller.abort();
      if (serverProbeId.current === probeId) serverProbeId.current += 1;
    };
  }, [normalizedServerUrl]);
  async function saveServerUrl(): Promise<string | null> {
    let nextUrl: string;
    try {
      nextUrl = requireServerUrl(serverUrl);
    } catch (error) {
      setMessage(null);
      Alert.alert("Server URL required", error instanceof Error ? error.message : String(error));
      return null;
    }
    if (serverProbe.url !== nextUrl || serverProbe.status !== "connected") {
      Alert.alert("Server not connected", "Check the address and wait for a successful connection before saving it.");
      return null;
    }
    const savedToken = await SecureStore.getItemAsync(TOKEN_KEY);
    if (savedToken && !(await confirmServerChange(apiBaseUrl, nextUrl))) {
      return null;
    }
    if (savedToken && !sameOrigin(apiBaseUrl, nextUrl)) {
      await Promise.all([SecureStore.deleteItemAsync(TOKEN_KEY), SecureStore.deleteItemAsync(OFFLINE_SESSION_KEY)]);
    }
    onApiBaseUrlChange(nextUrl);
    setServerUrl(nextUrl);
    await SecureStore.setItemAsync(SERVER_URL_KEY, nextUrl);
    setEditingServer(false);
    return nextUrl;
  }
  async function pasteServerUrl() {
    const clipboardValue = (await Clipboard.getStringAsync()).trim();
    if (!clipboardValue) {
      setMessage("Copy a server address first, then tap Paste address.");
      return;
    }
    setMessage(null);
    setServerUrl(clipboardValue);
  }
  function useHostedServer() {
    setMessage(null);
    setServerUrl(HOSTED_API_URL);
  }
  async function toggleServerEditor() {
    if (!editingServer) {
      setEditingServer(true);
      return;
    }
    await saveServerUrl();
  }
  async function submit() {
    setMessage("Signing in...");
    try {
      const nextUrl = await saveServerUrl();
      if (!nextUrl) return;
      const data = await apiFetch<Session>(nextUrl, `/auth/mobile/${mode}`, null, {
        method: "POST",
        body: JSON.stringify(mode === "login" ? { email, password } : { email, username, password })
      });
      await SecureStore.setItemAsync(TOKEN_KEY, data.token);
      onSession(data, nextUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not sign in");
    }
  }
  async function continueDev() {
    setMessage("Signing in...");
    try {
      const nextUrl = await saveServerUrl();
      if (!nextUrl) return;
      const data = await apiFetch<Session>(nextUrl, "/auth/mobile/dev", null);
      await SecureStore.setItemAsync(TOKEN_KEY, data.token);
      onSession(data, nextUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not sign in");
    }
  }
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.authPage}>
        <View style={styles.authBrand}>
          <Image accessible={false} source={require("./assets/icon.png")} style={styles.authBrandIcon} />
          <Text style={styles.brand}>Geostats</Text>
        </View>
        <Text style={styles.title}>{mode === "login" ? "Sign in" : "Create account"}</Text>
        <View style={styles.serverCard}>
          <View style={styles.serverSummary}>
            <View style={styles.flex}>
              <Text style={styles.serverLabel}>Geostats server</Text>
              <Text style={styles.serverHost} numberOfLines={1}>{displayServerHost(serverUrl)}</Text>
            </View>
            <View style={[styles.connectionBadge, serverStatus === "connected" && styles.connectionBadgeConnected, serverStatus === "unreachable" && styles.connectionBadgeError]}>
              <Text style={styles.connectionBadgeText}>{serverStatus === "checking" ? "Checking" : serverStatus === "connected" ? "Connected" : "Not found"}</Text>
            </View>
          </View>
          <Pressable onPress={() => void toggleServerEditor()} style={styles.serverChangeButton}>
            <Text style={styles.textButtonText}>{editingServer ? "Done" : "Change server"}</Text>
          </Pressable>
          {editingServer ? (
            <View style={styles.serverEditor}>
              <Text style={styles.muted}>Use the hosted Geostats service, or enter the address supplied by your server administrator.</Text>
              <Pressable onPress={useHostedServer} style={styles.secondaryButton}>
                <Text style={styles.secondaryButtonText}>Use hosted Geostats</Text>
              </Pressable>
              <Field label="Self-hosted server address" value={serverUrl} onChangeText={setServerUrl} autoCapitalize="none" keyboardType="url" />
              <Pressable onPress={pasteServerUrl} style={styles.secondaryButton}>
                <Text style={styles.secondaryButtonText}>Paste address</Text>
              </Pressable>
              <Text style={styles.muted}>You can paste api.example.com; Geostats adds https:// automatically.</Text>
            </View>
          ) : null}
        </View>
        {config.mode === "clerk" ? (
          clerkPublishableKey ? (
            <ClerkProvider key={clerkPublishableKey} publishableKey={clerkPublishableKey} tokenCache={tokenCache}>
              <ClerkAuthButton key={normalizedServerUrl} mode={mode} serverUrl={normalizedServerUrl} saveServerUrl={saveServerUrl} onSession={onSession} onMessage={setMessage} />
            </ClerkProvider>
          ) : (
            <Text style={styles.note}>Clerk is selected on this server, but it did not provide a publishable key.</Text>
          )
        ) : null}
        {config.mode === "password" ? (
          <>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
            {mode === "register" ? <Field label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" /> : null}
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />
            <PrimaryButton label={mode === "login" ? "Sign in" : "Register"} onPress={submit} />
          </>
        ) : null}
        {config.mode === "dev" ? <PrimaryButton label="Continue in dev mode" onPress={continueDev} /> : null}
        {config.mode !== "dev" ? (
          <Pressable onPress={() => setMode(mode === "login" ? "register" : "login")} style={styles.textButton}>
            <Text style={styles.textButtonText}>{mode === "login" ? "Need an account?" : "Already have an account?"}</Text>
          </Pressable>
        ) : null}
        {message ? <Text style={styles.note}>{message}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

export default function App() {
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_URL);
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [profileChecked, setProfileChecked] = useState(false);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const [screen, setScreen] = useState<ScreenId>("dashboard");
  const [jobs, setJobs] = useState<string[]>([]);
  const [importNotice, setImportNotice] = useState("");
  useEffect(() => {
    if (!session || !jobs.length) return;
    let active = true;
    const timer = setInterval(async () => {
      if (AppState.currentState !== "active") return;
      try {
        const { imports } = await apiFetchWithTimeout<{ imports: ImportListItem[] }>(apiBaseUrl, "/imports", session.token);
        if (!active) return;
        const finished = imports.filter(item => jobs.includes(item.id) && ["FAILED", "COMPLETED"].includes(item.status));
        const visible = new Set(imports.map(item => item.id));
        if (jobs.some(id => !visible.has(id))) setJobs(current => current.filter(id => !jobs.includes(id) || visible.has(id)));
        if (!finished.length) return;
        invalidateStatsSummary(apiBaseUrl, session.token);
        setImportNotice(finished.map(item => item.fileName + (item.status === "FAILED" ? " failed" : " completed")).join(" · "));
        setJobs(current => current.filter(id => !finished.some(item => item.id === id)));
      } catch { /* Retry when the app is online again. */ }
    }, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [jobs, session, apiBaseUrl]);
  const [incomingMysteryShare, setIncomingMysteryShare] = useState<IncomingMysteryShare | null>(null);
  const lastIncomingShare = useRef("");
  useEffect(() => {
    if (Platform.OS === "web") return;
    function receiveShare() {
      try {
        const payloads = Sharing.getSharedPayloads();
        const files = payloads.filter(item => item.value.startsWith("content://") && item.mimeType !== "text/plain").map((item, index) => {
          const extension = item.mimeType?.includes("zip") ? "zip" : "gpx";
          const name = item.value.split("/").pop() ?? "";
          return { uri: item.value, name: /\.(zip|gpx)$/i.test(name) ? name : `Shared-${index + 1}.${extension}` };
        });
        const text = files.length ? JSON.stringify(files) : payloads.filter(item => item.shareType === "text" || item.shareType === "url").map(item => item.value).join("\n").trim();
        if (!text || text === lastIncomingShare.current) return;
        lastIncomingShare.current = text;
        setIncomingMysteryShare({ id: Date.now(), text, files: files.length ? files : undefined });
      } catch {
        // Older native builds and Expo Go may not support incoming shares.
      }
    }
    receiveShare();
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") receiveShare(); });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (incomingMysteryShare && session && profileChecked && !needsOnboarding) setScreen(incomingMysteryShare.files ? "upload" : "mysteries");
  }, [incomingMysteryShare?.id, session?.user.id, profileChecked, needsOnboarding]);
  function finishIncomingShare(id: number) {
    if (incomingMysteryShare?.id !== id || lastIncomingShare.current !== incomingMysteryShare.text) return;
    lastIncomingShare.current = "";
    try { Sharing.clearSharedPayloads(); } catch { /* Unsupported native build. */ }
    setIncomingMysteryShare((pending) => pending?.id === id ? null : pending);
  }
  const contentScrollRef = useRef<ScrollView>(null);
  const sessionGenerationRef = useRef(0);
  function changeApiBaseUrl(nextUrl: string) {
    sessionGenerationRef.current += 1;
    invalidateStatsSummary(undefined, undefined, { notify: false });
    clearImportStatusTracking();
    setApiBaseUrl(nextUrl);
  }
  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let active = true;
    void Updates.checkForUpdateAsync()
      .then(async (result) => {
        if (!active || !result.isAvailable) return;
        await Updates.fetchUpdateAsync();
        if (!active) return;
        Alert.alert("Geostats updated", "A new revision is ready.", [
          { text: "Later", style: "cancel" },
          { text: "Restart now", onPress: () => void Updates.reloadAsync() }
        ]);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  async function acceptSession(nextSession: Session, baseUrl = apiBaseUrl) {
    const sessionGeneration = ++sessionGenerationRef.current;
    setProfileChecked(false);
    setProfileLoadError(null);
    setSession(nextSession);
    setNeedsOnboarding(false);
    try {
      const profile = await apiFetchWithTimeout<{ profile: any }>(baseUrl, "/profile", nextSession.token);
      if (sessionGenerationRef.current !== sessionGeneration) return;
      setNeedsOnboarding(!profile.profile);
      setProfileChecked(true);
      if (profile.profile) void storeOfflineIdentity(baseUrl, nextSession, () => sessionGenerationRef.current === sessionGeneration).catch(() => undefined);
    } catch (cause) {
      if (sessionGenerationRef.current !== sessionGeneration) return;
      if (!(cause instanceof ApiError) || cause.status >= 500) {
        const verified = await readOfflineIdentity(baseUrl, nextSession.token);
        if (sessionGenerationRef.current !== sessionGeneration) return;
        if (verified?.user.id === nextSession.user.id) {
          setProfileChecked(true);
          return;
        }
      }
      setProfileLoadError("Could not check your profile. Retry before continuing.");
    }
  }
  useEffect(() => {
    let active = true;
    const bootGeneration = sessionGenerationRef.current;
    const isCurrent = () => active && sessionGenerationRef.current === bootGeneration;
    void Promise.all([SecureStore.getItemAsync(SERVER_URL_KEY), SecureStore.getItemAsync(TOKEN_KEY)])
      .then(async ([serverUrl, token]) => {
        if (!isCurrent()) return;
        const nextUrl = serverUrl ? normalizeStoredServerUrl(serverUrl) : apiBaseUrl;
        setApiBaseUrl(nextUrl);
        if (!token) return;
        try {
          const data = await apiFetchWithTimeout<{ user: Session["user"] }>(nextUrl, "/auth/me", token);
          if (isCurrent()) await acceptSession({ token, user: data.user }, nextUrl);
        } catch (cause) {
          if (!isCurrent()) return;
          if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
            await Promise.all([SecureStore.deleteItemAsync(TOKEN_KEY), SecureStore.deleteItemAsync(OFFLINE_SESSION_KEY)]);
          } else if (!(cause instanceof ApiError) || cause.status >= 500) {
            const verified = await readOfflineIdentity(nextUrl, token);
            if (verified && isCurrent()) {
              setSession(verified);
              setProfileChecked(true);
            }
          }
        }
      })
      .catch(() => undefined)
      .finally(() => { if (active) setBooting(false); });
    return () => { active = false; };
  }, []);
  async function logout() {
    const token = session?.token;
    // Clearing the cache must not notify mounted summary hooks: their
    // invalidate listener would otherwise start another request with the token
    // that is being logged out.
    invalidateStatsSummary(undefined, undefined, { notify: false });
    clearImportStatusTracking();
    const generation = ++sessionGenerationRef.current;
    setJobs([]);
    setImportNotice("");
    setSigningOut(true);
    setSession(null);
    setProfileChecked(false);
    setProfileLoadError(null);
    setNeedsOnboarding(false);
    // Unmount authenticated screens before waiting on storage so their
    // schedulers cannot start another request with the old token.
    setScreen("dashboard");
    const serverLogout = token && apiFetchWithTimeout(apiBaseUrl, "/auth/logout", token, {
      method: "POST", credentials: "omit", redirect: "error"
    }).then(() => true, () => false);
    const localResults = await Promise.allSettled([SecureStore.deleteItemAsync(TOKEN_KEY), SecureStore.deleteItemAsync(OFFLINE_SESSION_KEY)]);
    setSigningOut(false);
    const serverConfirmed = await serverLogout;
    if (sessionGenerationRef.current !== generation) return;
    if (localResults.some((result) => result.status === "rejected")) {
      Alert.alert("Could not clear saved sign-in", "The device could not remove its saved sign-in. Try signing in and out again.");
    } else if (serverConfirmed === false) {
      Alert.alert("Signed out on this device", "Geostats could not confirm sign-out on the server. The previous session will expire automatically.");
    }
  }
  let content;
  if (booting || signingOut || (session && !profileChecked)) {
    content = <SafeAreaView style={styles.safeCenter}>{profileLoadError && session ? <><Text style={styles.note}>{profileLoadError}</Text><PrimaryButton label="Retry profile check" onPress={() => { void acceptSession(session); }} /><SecondaryButton label="Sign out" onPress={logout} /></> : <ActivityIndicator color="#f3b34d" />}</SafeAreaView>;
  } else if (!session) {
    content = <AuthScreen apiBaseUrl={apiBaseUrl} onApiBaseUrlChange={changeApiBaseUrl} onSession={acceptSession} />;
  } else if (needsOnboarding) {
    const generation = sessionGenerationRef.current;
    const isCurrent = () => sessionGenerationRef.current === generation;
    content = <OnboardingScreen apiBaseUrl={apiBaseUrl} token={session.token} onComplete={async () => {
      await storeOfflineIdentity(apiBaseUrl, session, isCurrent).catch(() => undefined);
      if (isCurrent()) setNeedsOnboarding(false);
    }} onLogout={logout} />;
  } else {
    const activePrimaryScreen = primaryScreens.includes(screen) ? screen : "explore";
    const ownsScrollRoot = screen === "ftf" || screen === "trackables";
    content = (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="light" />
        <View style={styles.shellHeader}>
          <View style={styles.brandLockup}>
            <Image accessible={false} source={require("./assets/icon.png")} style={styles.headerBrandIcon} />
            <View style={styles.headerBrandText}><Text style={styles.brandSmall}>Geostats</Text><Text numberOfLines={1} ellipsizeMode="tail" style={styles.shellContext}>{screenDetails[screen].label}</Text></View>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Open profile" onPress={() => setScreen("profile")} style={styles.avatarButton}>
            <Text style={styles.avatarText}>{session.user.username.slice(0, 1).toUpperCase()}</Text>
          </Pressable>
        </View>
        {importNotice && <Pressable accessibilityRole="button" onPress={() => { setImportNotice(""); setScreen("imports"); }}>
          <Text style={styles.note} accessibilityLiveRegion="polite">{importNotice} · View history</Text>
        </Pressable>}
        {ownsScrollRoot ? (
          <View style={styles.content}>
            <ScreenSwitch onQueued={id => setJobs(previous => [...previous, id])} incomingMysteryShare={incomingMysteryShare} onIncomingShareHandled={finishIncomingShare} apiBaseUrl={apiBaseUrl} screen={screen} token={session.token} userId={session.user.id} username={session.user.username} onNavigate={setScreen} onLogout={logout} onRequestScrollTop={() => contentScrollRef.current?.scrollTo({ y: 0, animated: false })} />
          </View>
        ) : (
          <ScrollView ref={contentScrollRef} key={screen} style={styles.content} contentContainerStyle={styles.contentInner} showsVerticalScrollIndicator={false}>
            <ScreenSwitch onQueued={id => setJobs(previous => [...previous, id])} incomingMysteryShare={incomingMysteryShare} onIncomingShareHandled={finishIncomingShare} apiBaseUrl={apiBaseUrl} screen={screen} token={session.token} userId={session.user.id} username={session.user.username} onNavigate={setScreen} onLogout={logout} onRequestScrollTop={() => contentScrollRef.current?.scrollTo({ y: 0, animated: false })} />
          </ScrollView>
        )}
        <View style={styles.bottomNav}>
          {primaryScreens.map((item) => {
            const detail = screenDetails[item];
            const active = activePrimaryScreen === item;
            return (
              <Pressable accessibilityRole="tab" accessibilityState={{ selected: active }} key={item} onPress={() => setScreen(item)} style={styles.bottomNavItem}>
                <View style={[styles.bottomNavIcon, active && styles.bottomNavIconActive]}><Text style={[styles.bottomNavGlyph, active && styles.bottomNavGlyphActive]}>{detail.icon}</Text></View>
                <Text style={[styles.bottomNavLabel, active && styles.bottomNavLabelActive]}>{detail.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    );
  }
  return <SafeAreaProvider>{content}</SafeAreaProvider>;
}

function ScreenSwitch({ onQueued, incomingMysteryShare, onIncomingShareHandled, apiBaseUrl, screen, token, userId, username, onNavigate, onLogout, onRequestScrollTop }: { onQueued: (id: string) => void; incomingMysteryShare: IncomingMysteryShare | null; onIncomingShareHandled: (id: number) => void; apiBaseUrl: string; screen: ScreenId; token: string; userId: string; username: string; onNavigate: (screen: ScreenId) => void; onLogout: () => void; onRequestScrollTop: () => void }) {
  if (screen === "dashboard") return <DashboardScreen apiBaseUrl={apiBaseUrl} token={token} username={username} onNavigate={onNavigate} />;
  if (screen === "explore") return <ExploreScreen username={username} onNavigate={onNavigate} />;
  if (screen === "stats") return <StatsScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "field") return <FieldHubScreen key={userId} userId={userId} />;
  if (screen === "logbook") return <LogbookScreen key={JSON.stringify([apiBaseUrl, userId])} apiBaseUrl={apiBaseUrl} token={token} apiFetch={apiFetch} />;
  if (screen === "goals") return <GoalsScreen apiBaseUrl={apiBaseUrl} token={token} apiFetch={apiFetch} />;
  if (screen === "friends") return <FriendsScreen apiBaseUrl={apiBaseUrl} token={token} apiFetch={apiFetch} />;
  if (screen === "map") return <MapScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "scratch") return <ScratchScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "milestones") return <MilestonesScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "ftf") return <FtfScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "hides") return <HidesScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "trackables") return <TrackablesScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "mysteries") return <MysteriesScreen incomingShare={incomingMysteryShare?.files ? null : incomingMysteryShare} onIncomingShareHandled={onIncomingShareHandled} apiBaseUrl={apiBaseUrl} token={token} userId={userId} onRequestScrollTop={onRequestScrollTop} />;
  if (screen === "challenges") return <ChallengesScreen apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "travel") return <TravelScreen key={`${apiBaseUrl}:${userId}`} apiBaseUrl={apiBaseUrl} token={token} userId={userId} />;
  if (screen === "upload") return <UploadScreen onQueued={onQueued} userId={userId} incoming={incomingMysteryShare} handled={onIncomingShareHandled} key={JSON.stringify([apiBaseUrl, userId])} apiBaseUrl={apiBaseUrl} token={token} />;
  if (screen === "imports") return <ImportsScreen apiBaseUrl={apiBaseUrl} token={token} onNavigate={onNavigate} onQueued={onQueued} />;
  return <ProfileScreen apiBaseUrl={apiBaseUrl} token={token} onLogout={onLogout} />;
}

function OnboardingScreen({ apiBaseUrl, token, onComplete, onLogout }: { apiBaseUrl: string; token: string; onComplete: () => Promise<void>; onLogout: () => void }) {
  const [gcUsername, setGcUsername] = useState("");
  const [homeLatitude, setHomeLatitude] = useState("");
  const [homeLongitude, setHomeLongitude] = useState("");
  const [timeZone, setTimeZone] = useState(defaultTimeZone);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setLoading(true);
    setError(null);
    try {
      await apiFetch<{ profile: any }>(apiBaseUrl, "/profile", token, {
        method: "PUT",
        body: JSON.stringify({
          gcUsername,
          homeLatitude: parseOptionalNumber(homeLatitude),
          homeLongitude: parseOptionalNumber(homeLongitude),
          timeZone
        })
      });
      await onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile");
    } finally {
      setLoading(false);
    }
  }
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.authPage}>
        <Text style={styles.eyebrow}>Profile setup</Text>
        <Text style={styles.title}>Set up Geostats</Text>
        <Text style={styles.muted}>Add the required profile details before importing and reviewing your cache statistics.</Text>
        <Field label="Geocaching username" value={gcUsername} onChangeText={setGcUsername} autoCapitalize="none" />
        <Field label="Home latitude" value={homeLatitude} onChangeText={setHomeLatitude} keyboardType="numeric" />
        <Field label="Home longitude" value={homeLongitude} onChangeText={setHomeLongitude} keyboardType="numeric" />
        <Field label="Time zone" value={timeZone} onChangeText={setTimeZone} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <PrimaryButton label={loading ? "Saving..." : "Save profile"} onPress={save} />
        <Pressable onPress={onLogout} style={styles.textButton}><Text style={styles.textButtonText}>Logout</Text></Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function ExploreScreen({ username, onNavigate }: { username: string; onNavigate: (screen: ScreenId) => void }) {
  return (
    <>
      <PageTitle eyebrow="Everything in one place" title="Explore Geostats" />
      <View style={styles.exploreIntro}>
        <Text style={styles.exploreIntroTitle}>Where to next, {username}?</Text>
        <Text style={styles.exploreIntroText}>Your maps, cache management, imports, puzzles, and publishing tools are organized below.</Text>
      </View>
      {exploreGroups.map((group) => (
        <View key={group.title} style={styles.exploreGroup}>
          <View style={styles.exploreGroupHeading}>
            <Text style={styles.exploreGroupTitle}>{group.title}</Text>
            <Text style={styles.muted}>{group.subtitle}</Text>
          </View>
          <View style={styles.featureGrid}>
            {group.screens.map((item) => <FeatureCard key={item} screen={item} onPress={() => onNavigate(item)} />)}
          </View>
        </View>
      ))}
    </>
  );
}

function DashboardScreen({ apiBaseUrl, token, username, onNavigate }: { apiBaseUrl: string; token: string; username: string; onNavigate: (screen: ScreenId) => void }) {
  const stats = useStatsSummary(apiBaseUrl, token);
  const imports = useImports(apiBaseUrl, token);
  const s = stats.data.stats;
  const latestImport = imports.data.imports[0];
  const importActive = hasActiveImports(imports.data.imports);
  const hadActiveImport = useRef(false);
  useEffect(() => {
    if (!importActive) {
      if (!hadActiveImport.current) return;
      hadActiveImport.current = false;
      return schedulePostImportStatsRefresh(stats.refresh);
    }
    hadActiveImport.current = true;
    const interval = setInterval(() => {
      void imports.refresh();
    }, 3000);
    return () => clearInterval(interval);
  }, [importActive]);
  return (
    <>
      <PageTitle eyebrow={`Welcome back, ${username}`} title="Your cache archive" />
      <View style={styles.heroCard}>
        <View style={styles.heroGlow} />
        <Text style={styles.heroKicker}>{importActive ? "IMPORT IN PROGRESS" : "ARCHIVE AT A GLANCE"}</Text>
        <Text style={styles.heroValue}>{Number(s.totalFinds ?? 0).toLocaleString()}</Text>
        <Text style={styles.heroLabel}>lifetime finds across {s.countries?.length ?? 0} countries</Text>
        <View style={styles.heroActions}>
          <Pressable onPress={() => onNavigate("upload")} style={styles.heroPrimaryAction}><Text style={styles.heroPrimaryActionText}>＋ Import finds</Text></Pressable>
          <Pressable onPress={() => onNavigate("map")} style={styles.heroSecondaryAction}><Text style={styles.heroSecondaryActionText}>Open map  ›</Text></Pressable>
        </View>
      </View>
      <StatGrid rows={[["Total finds", s.totalFinds ?? 0], ["Cache types", s.cacheTypes?.length ?? 0], ["Countries", s.countries?.length ?? 0], ["Longest streak", `${s.streaks?.longest ?? 0} days`]]} />
      <View style={styles.quickActions}>
        {(["scratch", "milestones", "trackables", "mysteries", "travel"] as ScreenId[]).map((item) => <QuickAction key={item} screen={item} onPress={() => onNavigate(item)} />)}
      </View>
      <Panel title="At a glance" subtitle={`Last import: ${dateText(imports.data.imports[0]?.createdAt)}`}>
        <Bars data={latestTwelveMonths(s.findsByMonth ?? [])} />
        <KeyValue rows={[["Best day", s.summaryNumbers?.bestDay ? `${s.summaryNumbers.bestDay.count} on ${s.summaryNumbers.bestDay.key}` : "-"], ["Best month", s.summaryNumbers?.bestMonth ? `${s.summaryNumbers.bestMonth.count} in ${s.summaryNumbers.bestMonth.key}` : "-"], ["Cache days", s.summaryNumbers?.cachingDays ?? 0], ["Average/day", s.summaryNumbers?.findsPerDay?.toFixed(2) ?? "0.00"], ["Average distance", s.distanceStats?.averageDistanceKm == null ? "-" : `${Math.round(s.distanceStats.averageDistanceKm)} km`]]} />
      </Panel>
      <BadgesPanel apiBaseUrl={apiBaseUrl} stats={s} token={token} />
      <LoadState loading={stats.loading || imports.loading} error={stats.error || imports.error} />
    </>
  );
}

function StatsScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const { data, loading, error } = useStatsSummary(apiBaseUrl, token);
  const [section, setSection] = useState("Overview");
  const s = data.stats;
  return (
    <>
      <PageTitle eyebrow="Your caching story" title="Statistics" />
      <StatGrid rows={[["Total finds", s.totalFinds ?? 0], ["Longest streak", `${s.streaks?.longest ?? 0} days`], ["Current streak", `${s.streaks?.current ?? 0} days`], ["Milestones", s.milestoneStats?.countMilestones?.length ?? 0]]} />
      <Segmented values={["Overview", "Patterns", "History"]} active={section} onPress={setSection} />
      {section === "Overview" ? <>
        <Panel title="Finds by month" subtitle="Rolling latest 12 months"><Bars data={latestTwelveMonths(s.findsByMonth ?? [])} /></Panel>
        <Panel title="Summary numbers"><KeyValue rows={[["Total days", s.summaryNumbers?.totalDays ?? 0], ["Finds/caching day", s.summaryNumbers?.findsPerCachingDay?.toFixed(2) ?? "0.00"], ["Finds/week", s.summaryNumbers?.findsPerWeek?.toFixed(2) ?? "0.00"], ["Last 365 finds", s.summaryNumbers?.last365Finds ?? 0]]} /></Panel>
        <Panel title="Difficulty / Terrain"><DifficultyGrid data={s.difficultyTerrain ?? []} /></Panel>
        <Panel title="Home distance">{s.distanceStats ? <><KeyValue rows={[["Average distance", s.distanceStats.averageDistanceKm == null ? "-" : `${Math.round(s.distanceStats.averageDistanceKm)} km`], ["Maximum distance", s.distanceStats.maxDistanceKm == null ? "-" : `${Math.round(s.distanceStats.maxDistanceKm)} km`], ["Bearing degrees", s.distanceStats.bearingBuckets?.filter((x: PercentBucket) => x.count > 0).length ?? 0]]} /><Text style={styles.sectionLabel}>Distance buckets</Text><Bars data={s.distanceStats.distanceBuckets ?? []} /><Text style={styles.sectionLabel}>Bearings from home</Text><Bars data={s.distanceStats.bearingBuckets ?? []} /></> : <Text style={styles.muted}>Set home coordinates in Profile to show distance and bearing stats.</Text>}</Panel>
      </> : null}
      {section === "Patterns" ? <>
        <BreakdownPanel title="Cache breakdowns" groups={[["Cache types", s.cacheTypes ?? []], ["Sizes", s.sizes ?? []], ["Countries", s.countries ?? []], ["Regions", s.regions ?? []], ["Counties / municipalities", s.counties ?? []], ["Finds by difficulty", s.findsByDifficulty ?? []], ["Finds by terrain", s.findsByTerrain ?? []], ["Finds by calendar month", s.findsByCalendarMonth ?? []], ["Finds by weekday", s.findsByWeekday ?? []], ["Finds by year placed", s.findsByPlacedYear ?? []], ["Finds to today for each year", s.findsToTodayByYear ?? []], ["Average difficulty per year", s.averageDifficultyPerYear ?? s.averageDifficultyByYear ?? []], ["Average terrain per year", s.averageTerrainPerYear ?? s.averageTerrainByYear ?? []], ["Top hiders", (s.ownerBuckets ?? []).slice(0, 20)]]} />
        <Panel title="Elevation"><Bars data={s.elevationBuckets ?? []} /></Panel>
        <ExtremeCachesPanel apiBaseUrl={apiBaseUrl} token={token} />
      </> : null}
      {section === "History" ? <>
        <Panel title="Way to 81"><Rows rows={(s.wayTo81 ?? []).map((entry: any) => [String(entry.index), `${entry.gcCode} ${entry.name}`, `${entry.difficulty}/${entry.terrain}`])} /></Panel>
        <Panel title="Finds by found date"><CalendarHeatmap data={s.foundDateMatrix ?? []} /></Panel>
        <Panel title="Finds by hidden date"><CalendarHeatmap data={s.hiddenDateMatrix ?? []} /></Panel>
        <Panel title="Finds by hidden month"><MonthMatrix data={s.hiddenMonthMatrix ?? []} /></Panel>
        <Panel title="Finds per month and year"><MonthMatrix data={s.findsByMonth ?? []} /></Panel>
      </> : null}
      <LoadState loading={loading} error={error} />
    </>
  );
}

function MapScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const [points, setPoints] = useState<CachePoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mapFilter, setMapFilter] = useState("All");
  useEffect(() => {
    void Promise.allSettled([apiFetch<{ points: CachePoint[] }>(apiBaseUrl, "/map/caches", token), apiFetch<{ points: CachePoint[] }>(apiBaseUrl, "/map/hides", token)]).then(([finds, hides]) => {
      const findPoints = finds.status === "fulfilled" ? finds.value.points : [];
      const hidePoints = hides.status === "fulfilled" ? hides.value.points : [];
      setPoints([...findPoints, ...hidePoints]);
      if (finds.status === "rejected" && hides.status === "rejected") setError("Could not load map points.");
    });
  }, [apiBaseUrl, token]);
  const findCount = points.filter((p) => !p.isOwnHide).length;
  const visiblePoints = mapFilter === "Finds" ? points.filter((point) => !point.isOwnHide) : mapFilter === "Hides" ? points.filter((point) => point.isOwnHide) : points;
  const recent = [...visiblePoints].sort((a, b) => Date.parse(b.foundAt ?? b.placedAt ?? "") - Date.parse(a.foundAt ?? a.placedAt ?? "")).slice(0, 24);
  return (
    <>
      <PageTitle eyebrow="Your caching footprint" title="Map" />
      <StatGrid rows={[["Finds", findCount], ["Own hides", points.length - findCount]]} />
      <Segmented values={["All", "Finds", "Hides"]} active={mapFilter} onPress={setMapFilter} />
      <Panel title={`${visiblePoints.length.toLocaleString()} points in view`} subtitle="Tap a marker for cache details">
        <NativeMap key={mapFilter} points={visiblePoints} />
        <View style={styles.mapLegend}>
          <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: "#4ec878" }]} /><Text style={styles.muted}>Finds</Text></View>
          <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: "#64d2a4" }]} /><Text style={styles.muted}>Own hides</Text></View>
          <Text style={styles.mapHint}>Showing up to {MAX_NATIVE_MAP_MARKERS.toLocaleString()} markers</Text>
        </View>
      </Panel>
      <Panel title="Recent locations" subtitle={`Latest ${mapFilter.toLowerCase()} in your archive`}>{recent.map((point) => <CacheRow key={`${point.isOwnHide ? "h" : "f"}-${point.gcCode}-${point.id}`} point={point} />)}</Panel>
      <LoadState loading={points.length === 0 && !error} error={error} />
    </>
  );
}

function ScratchScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const { data, loading, error } = useApi<{ totalFinds?: number; truncated?: boolean; limit?: number; continents?: CountBucket[]; countries?: any[]; maxCountryCount?: number }>(apiBaseUrl, token, "/map/scratch", { countries: [], continents: [] });
  const [selected, setSelected] = useState<string | null>(null);
  const [level, setLevel] = useState<ScratchLevel>("countries");
  const [boundaryData, setBoundaryData] = useState<BoundaryFeatureCollection | null>(null);
  const [boundaryError, setBoundaryError] = useState<string | null>(null);
  const [points, setPoints] = useState<CachePoint[]>([]);
  const [detailBuckets, setDetailBuckets] = useState<Record<string, LocationBucket[]>>({});
  const [resolvedConfig, setResolvedConfig] = useState<{
    level: ScratchLevel;
    country: string | null;
    config: ScratchBoundaryConfig;
  }>({
    level: "countries",
    country: null,
    config: { source: COUNTRY_GEOJSON_URL, propertyName: "name", isDetail: false }
  });
  const countries = data.countries ?? [];
  const baseActive = countries.find((c) => c.name === selected) ?? countries[0];
  const active = baseActive
    ? {
        ...baseActive,
        regions: detailBuckets[`${baseActive.name}:regions`] ?? baseActive.regions ?? [],
        counties: detailBuckets[`${baseActive.name}:counties`] ?? baseActive.counties ?? []
      }
    : baseActive;
  const configIsCurrent = resolvedConfig.level === level && resolvedConfig.country === (active?.name ?? null);
  const supportsDetail = level === "countries" || (configIsCurrent && resolvedConfig.config.isDetail);
  const effectiveLevel = supportsDetail ? level : "countries";
  const config = configIsCurrent
    ? resolvedConfig.config
    : { source: COUNTRY_GEOJSON_URL, propertyName: "name", isDetail: false };
  const levelBuckets = scratchBucketsForLevel(countries, active, effectiveLevel);
  const max = Math.max(1, data.maxCountryCount ?? 1);

  useEffect(() => {
    let mounted = true;
    void apiFetch<{ points: CachePoint[] }>(apiBaseUrl, "/map/caches", token)
      .then((pointData) => {
        if (mounted) setPoints(pointData.points);
      })
      .catch(() => {
        if (mounted) setPoints([]);
      });
    return () => {
      mounted = false;
    };
  }, [apiBaseUrl, token]);

  useEffect(() => {
    let mounted = true;
    const country = active?.name ?? null;
    void boundaryConfigForLevel(level, country).then((nextConfig) => {
      if (mounted) setResolvedConfig({ level, country, config: nextConfig });
    });
    return () => {
      mounted = false;
    };
  }, [active?.name, level]);

  useEffect(() => {
    if (!configIsCurrent) return;
    let mounted = true;
    setBoundaryData(null);
    setBoundaryError(null);
    void loadScratchGeoJson(config.source)
      .then((geoJson) => {
        if (mounted) setBoundaryData(geoJson);
      })
      .catch((err) => {
        if (mounted) setBoundaryError(err instanceof Error ? err.message : "Could not load map boundaries.");
      });
    return () => {
      mounted = false;
    };
  }, [config.source, configIsCurrent]);

  useEffect(() => {
    if (!configIsCurrent || !config.isDetail || level === "countries" || points.length === 0 || !active?.name) return;
    let mounted = true;
    const bucketKey = `${active.name}:${level}`;
    void deriveBucketsFromBoundaries(points, config.source, config.propertyName)
      .then((buckets) => {
        if (mounted) setDetailBuckets((current) => ({ ...current, [bucketKey]: buckets }));
      })
      .catch(() => {
        if (mounted) setDetailBuckets((current) => ({ ...current, [bucketKey]: [] }));
      });
    return () => {
      mounted = false;
    };
  }, [active?.name, config.isDetail, config.propertyName, config.source, configIsCurrent, level, points]);
  return (
    <>
      <PageTitle eyebrow="Scratch-off coverage" title="Scratch Map" />
      <StatGrid rows={[["Logged finds", data.truncated ? `${data.limit}+` : data.totalFinds ?? 0], ["Continents", data.continents?.length ?? 0], ["Countries", countries.length], ["Top country", countries[0]?.name ?? "-"]]} />
      <Panel title="Coverage map" subtitle={effectiveLevel === level ? `${effectiveLevel} in view` : "Country map shown until region data is added"}>
        <View style={styles.segmented}>
          {(["countries", "regions", "counties"] as ScratchLevel[]).map((item) => (
            <Pressable key={item} onPress={() => setLevel(item)} style={[styles.segmentButton, level === item && styles.segmentButtonActive]}>
              <Text style={[styles.segmentText, level === item && styles.segmentTextActive]}>{item}</Text>
            </Pressable>
          ))}
        </View>
        {Platform.OS === "web" || !NATIVE_MAP_AVAILABLE ? (
          <ScratchMapFallback buckets={levelBuckets} max={effectiveLevel === "countries" ? max : Math.max(1, ...levelBuckets.map((bucket: any) => bucket.count ?? 0))} />
        ) : (
          <ScratchNativeMap
            activeCountry={active}
            boundaryData={configIsCurrent ? boundaryData : null}
            buckets={levelBuckets}
            level={effectiveLevel}
            max={effectiveLevel === "countries" ? max : Math.max(1, ...levelBuckets.map((bucket: any) => bucket.count ?? 0))}
            propertyName={config.propertyName}
            selectedName={effectiveLevel === "countries" ? active?.name : null}
            onSelect={(name) => {
              if (effectiveLevel === "countries") {
                const key = countryNameKey(name);
                const matched = countries.find((country) => countryNameKey(country.name) === key);
                if (matched) setSelected(matched.name);
              }
            }}
          />
        )}
        {configIsCurrent && boundaryError ? <Text style={styles.error}>{boundaryError}</Text> : null}
        {level !== "countries" && configIsCurrent && !supportsDetail ? <Text style={styles.muted}>Region and county polygons are not available for this country.</Text> : null}
      </Panel>
      <Panel title="Continents"><Bars data={data.continents ?? []} nameKey="name" /></Panel>
      <Panel title="Countries">{countries.map((country) => <Pressable key={country.name} onPress={() => setSelected(country.name)} style={[styles.countryRow, active?.name === country.name && styles.countryRowActive]}><View style={[styles.countrySwatch, { opacity: 0.3 + Math.min(0.7, country.count / max) }]} /><View style={styles.flex}><Text style={styles.rowTitle}>{country.name}</Text><Text style={styles.muted}>{country.continent} - {country.count} finds</Text></View></Pressable>)}</Panel>
      <Panel title={active?.name ?? "No country yet"} subtitle="Regions and counties"><Text style={styles.sectionLabel}>Regions</Text><Bars data={active?.regions ?? []} nameKey="name" /><Text style={styles.sectionLabel}>Counties</Text><Bars data={active?.counties ?? []} nameKey="name" /></Panel>
      <LoadState loading={loading} error={error} />
    </>
  );
}

function MilestonesScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const { data, loading, error } = useStatsSummary(apiBaseUrl, token);
  const m = data.stats.milestoneStats ?? {};
  return (
    <>
      <PageTitle eyebrow="Progress markers" title="Milestones" />
      <StatGrid rows={[["Count marks", m.countMilestones?.length ?? 0], ["Countries", m.firstByCountry?.length ?? 0], ["Types", m.firstByType?.length ?? 0], ["D/T firsts", m.firstByDifficultyTerrain?.length ?? 0]]} />
      <MilestoneList title="Find count milestones" rows={m.countMilestones ?? []} labelKey="count" />
      <MilestoneList title="First cache by country" rows={m.firstByCountry ?? []} />
      <MilestoneList title={m.homeCountry ? `First cache by region in ${m.homeCountry}` : "First cache by region"} rows={m.firstByHomeCountryRegion ?? []} />
      <MilestoneList title="First cache by type" rows={m.firstByType ?? []} />
      <MilestoneList title="First cache by size" rows={m.firstBySize ?? []} />
      <MilestoneList title="First cache by difficulty / terrain" rows={m.firstByDifficultyTerrain ?? []} />
      <LoadState loading={loading} error={error} />
    </>
  );
}

function FtfScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const summary = useStatsSummary(apiBaseUrl, token);
  const finds = useApi<{ finds: any[]; nextCursor: string | null }>(apiBaseUrl, token, "/stats/ftf/finds?limit=100", { finds: [], nextCursor: null });
  const [extraFinds, setExtraFinds] = useState<any[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const s = summary.data.stats.ftfStats ?? {};
  const listGenerationRef = useRef(0);
  const listIdentity = `${apiBaseUrl.length}:${apiBaseUrl}|${token.length}:${token}`;
  const listIdentityRef = useRef(listIdentity);
  const firstPageRef = useRef(finds.data.finds);
  const loadMoreSequenceRef = useRef(0);
  const mountedRef = useRef(true);
  if (listIdentityRef.current !== listIdentity) {
    listIdentityRef.current = listIdentity;
    listGenerationRef.current += 1;
    loadMoreSequenceRef.current += 1;
  }
  if (firstPageRef.current !== finds.data.finds) {
    firstPageRef.current = finds.data.finds;
    listGenerationRef.current += 1;
    loadMoreSequenceRef.current += 1;
  }
  const allFinds = useMemo(() => {
    const seen = new Set<string>();
    return [...finds.data.finds, ...extraFinds].filter((find) => {
      if (seen.has(find.id)) return false;
      seen.add(find.id);
      return true;
    });
  }, [extraFinds, finds.data.finds]);
  const visibleFinds = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return allFinds;
    return allFinds.filter((find) => `${find.cache.gcCode} ${find.cache.name}`.toLowerCase().includes(normalizedQuery));
  }, [allFinds, query]);
  const ftfRows = useMemo(() => s.rows ?? [], [s.rows]);
  useEffect(() => {
    setNextCursor(finds.data.nextCursor);
    setExtraFinds([]);
    setLoadingMore(false);
  }, [finds.data.finds]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      listGenerationRef.current += 1;
      loadMoreSequenceRef.current += 1;
    };
  }, []);
  async function toggle(find: any) {
    setActionError(null);
    try {
      await apiFetch(apiBaseUrl, `/stats/ftf/finds/${find.id}`, token, { method: "PATCH", body: JSON.stringify({ isFtf: !find.isFtf }) });
      await Promise.all([summary.refresh(), finds.refresh()]);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update FTF status.");
    }
  }
  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const requestGeneration = listGenerationRef.current;
    const requestSequence = loadMoreSequenceRef.current + 1;
    loadMoreSequenceRef.current = requestSequence;
    const requestCursor = nextCursor;
    setLoadingMore(true);
    setActionError(null);
    try {
      const page = await apiFetch<{ finds: any[]; nextCursor: string | null }>(apiBaseUrl, `/stats/ftf/finds?limit=100&cursor=${encodeURIComponent(requestCursor)}`, token);
      if (!mountedRef.current || listGenerationRef.current !== requestGeneration || loadMoreSequenceRef.current !== requestSequence) return;
      setExtraFinds((current) => [...current, ...page.finds]);
      setNextCursor(page.nextCursor);
    } catch (error) {
      if (!mountedRef.current || listGenerationRef.current !== requestGeneration || loadMoreSequenceRef.current !== requestSequence) return;
      setActionError(error instanceof Error ? error.message : "Could not load more finds.");
    } finally {
      if (mountedRef.current && listGenerationRef.current === requestGeneration && loadMoreSequenceRef.current === requestSequence) {
        setLoadingMore(false);
      }
    }
  }

  const sections = useMemo(() => [
    { key: "ftf-results", kind: "results" as const, title: "FTF list", subtitle: `${ftfRows.length.toLocaleString()} listed`, data: ftfRows },
    { key: "ftf-mark", kind: "mark" as const, title: "Mark FTF finds", subtitle: `${allFinds.length.toLocaleString()} loaded`, data: visibleFinds }
  ], [allFinds.length, ftfRows, visibleFinds]);

  const listHeader = (
    <View style={styles.virtualListHeader}>
      <PageTitle eyebrow="First to find" title="FTF" />
      <StatGrid rows={[["FTF finds", s.total ?? 0], ["Percent", s.percentOfFinds == null ? "-" : `${s.percentOfFinds.toFixed(2)}%`], ["Average interval", s.averageIntervalDays == null ? "-" : `${s.averageIntervalDays.toFixed(1)} days`], ["Archived", s.archivedCount ?? 0]]} />
      <Panel title="Some numbers"><KeyValue rows={[["First", s.first ? `${s.first.gcCode} ${dateText(s.first.dateTime)}` : "-"], ["Latest", s.latest ? `${s.latest.gcCode} ${dateText(s.latest.dateTime)}` : "-"], ["Best day", s.bestDay ? `${s.bestDay.count} on ${s.bestDay.key}` : "-"], ["Best month", s.bestMonth ? `${s.bestMonth.count} in ${s.bestMonth.key}` : "-"], ["Average distance", s.averageDistanceKm == null ? "-" : `${Math.round(s.averageDistanceKm)} km`]]} /></Panel>
      <BreakdownPanel title="FTF breakdowns" groups={[["FTF by year", s.byYear ?? []], ["FTF by month", s.byMonth ?? []], ["FTFs by calendar month", s.byCalendarMonth ?? []], ["FTFs by type", s.byType ?? []], ["FTFs by size", s.bySize ?? []], ["FTFs by difficulty", s.byDifficulty ?? []], ["FTFs by terrain", s.byTerrain ?? []], ["FTFs by country", s.byCountry ?? []], ["FTFs by region", s.byRegion ?? []], ["FTFs by weekday", s.byWeekday ?? []]]} />
      <Panel title="First FTF by location"><Rows rows={(s.firstByLocation ?? []).map((row: any) => [row.label, row.gcCode, row.name, dateText(row.date)])} /></Panel>
      <Panel title="First FTF by type"><Rows rows={(s.firstByType ?? []).map((row: any) => [row.label, row.gcCode, row.name, dateText(row.date)])} /></Panel>
      <Panel title="FTFs by found date"><CalendarHeatmap data={s.foundDateMatrix ?? []} /></Panel>
      <Panel title="FTF D/T chart"><DifficultyGrid data={s.byDifficultyTerrain ?? []} /></Panel>
      <Panel title="Way to 81 (FTF)"><Rows rows={(s.wayTo81 ?? []).map((row: any) => [String(row.index), row.gcCode, `${row.difficulty}/${row.terrain}`])} /></Panel>
      <Panel title="FTF map"><NativeMap points={ftfRows.map((row: any) => ftfRowToMapPoint(row))} /></Panel>
    </View>
  );

  return (
    <SectionList
      style={styles.content}
      contentContainerStyle={[styles.contentInner, styles.virtualListInner]}
      sections={sections}
      ListHeaderComponent={listHeader}
      ListFooterComponent={<LoadState loading={summary.loading || finds.loading} error={summary.error || finds.error} />}
      keyExtractor={(item: any, index) => item.id ? `find-${item.id}` : `ftf-${item.gcCode ?? "row"}-${item.dateTime ?? "date"}-${index}`}
      renderSectionHeader={({ section }) => (
        <View style={styles.virtualSectionHeader}>
          <Text style={styles.panelTitle}>{section.title}</Text>
          <Text style={styles.muted}>{section.subtitle}</Text>
          {section.kind === "mark" ? <Field label="Search loaded finds" value={query} onChangeText={setQuery} autoCapitalize="none" /> : null}
        </View>
      )}
      renderItem={({ item, section }) => section.kind === "results" ? (
        <View style={styles.virtualRow}><CacheRow point={ftfRowToListPoint(item)} /></View>
      ) : (
        <Pressable onPress={() => void toggle(item)} style={[styles.toggleRow, item.isFtf && styles.toggleRowActive]}><Text style={styles.rowTitle}>{item.cache.gcCode} - {item.cache.name}</Text><Text style={styles.muted}>{item.isFtf ? "Marked FTF" : "Tap to mark"} - {dateText(item.foundAt)}{hasDtData(item.cache) ? ` · D/T ${formatShortDt(item.cache.difficulty, item.cache.terrain)}` : ""}{item.cache?.size ? ` · ${item.cache.size}` : ""}</Text></Pressable>
      )}
      renderSectionFooter={({ section }) => section.kind === "results" ? (
        section.data.length > 0 ? null : <Text style={styles.virtualEmpty}>No FTF rows yet.</Text>
      ) : (
        <View style={styles.virtualSectionFooter}>
          {section.data.length === 0 ? <Text style={styles.virtualEmpty}>{allFinds.length ? "No loaded finds match this search." : "No finds available to mark."}</Text> : null}
          {nextCursor ? <SecondaryButton label={loadingMore ? "Loading..." : "Load 100 more"} onPress={() => void loadMore()} /> : null}
          {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
        </View>
      )}
      ListFooterComponentStyle={styles.virtualListFooter}
      stickySectionHeadersEnabled={false}
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      updateCellsBatchingPeriod={50}
      windowSize={7}
      removeClippedSubviews
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  );
}

function HidesScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const { data, loading, error } = useStatsSummary(apiBaseUrl, token);
  const h = data.stats.hideStats ?? {};
  const ownerGroups: Array<[string, any[]]> = [
    ["Cumulative logs on my caches", h.cumulativeReceivedLogsByMonth ?? []],
    ["Caching karma", h.receivedLogsByYear ?? []],
    ["Logs on hides by month", h.receivedLogsByMonth ?? []]
  ];
  if ((h.finderCountryBuckets ?? []).some((row: any) => row.key !== "Unknown" && row.count > 0)) {
    ownerGroups.push(["Finders by country", h.finderCountryBuckets ?? []]);
  }
  ownerGroups.push(
    ["Placed by year", h.hidesByYear ?? []],
    ["Placed by month", h.hidesByMonth ?? []],
    ["Placed by country", h.hidesByCountry ?? []],
    ["Placed by region", h.hidesByRegion ?? []],
    ["Top finders of my caches", h.finderBuckets ?? []],
    ["Received log types", h.receivedLogsByType ?? []],
    ["Placed by type", h.hidesByType ?? []],
    ["Placed by size", h.hidesBySize ?? []],
    ["Placed by difficulty", h.hidesByDifficulty ?? []],
    ["Placed by terrain", h.hidesByTerrain ?? []],
    ["Logs by calendar month", h.receivedLogsByCalendarMonth ?? []],
    ["Logs by weekday", h.receivedLogsByWeekday ?? []]
  );
  return (
    <>
      <PageTitle eyebrow="Owner statistics" title="Hides" />
      <StatGrid rows={[["Owned", h.totalHides ?? 0], ["Active", h.activeHides ?? 0], ["Received logs", h.totalReceivedLogs ?? 0], ["Finders", h.totalUniqueFinders ?? 0]]} />
      <BreakdownPanel title="Owner charts" groups={ownerGroups} />
      <Panel title="Owned cache statistics"><KeyValue rows={(h.hideSummaryRows ?? []).map((row: any) => [row.label, row.value])} /></Panel>
      <Panel title="Placed D/T chart"><DifficultyGrid data={h.hidesByDifficultyTerrain ?? []} /></Panel>
      <Panel title="Placed by hidden date"><CalendarHeatmap data={h.placedHiddenDateMatrix ?? []} /></Panel>
      <Panel title="Received by log date"><CalendarHeatmap data={h.receivedFoundDateMatrix ?? []} /></Panel>
      <Panel title="Logs received"><Rows rows={(h.logsReceived ?? []).map((row: any) => [row.gcCode, row.name, `${row.finds} logs`])} /></Panel>
      <Panel title="Recent imported logs"><Rows rows={(h.recentReceivedLogs ?? []).map((row: any) => [row.date, `${row.type} · ${row.finder}`, row.gcCode])} /></Panel>
      <LoadState loading={loading} error={error} />
    </>
  );
}


function TrackablesScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const trackables = useApi<{ trackables: MobileTrackable[]; summary: { total: number; stuck: number; byState: Partial<Record<TrackableState, number>> } }>(apiBaseUrl, token, "/trackables", { trackables: [], summary: { total: 0, stuck: 0, byState: {} } });
  const journey = useApi<{ points: TrackableJourneyPoint[]; total: number; truncated: boolean; unmapped: number }>(apiBaseUrl, token, "/trackables/map", { points: [], total: 0, truncated: false, unmapped: 0 });
  const [trackingCode, setTrackingCode] = useState("");
  const [name, setName] = useState("");
  const [state, setState] = useState<TrackableState>("DISCOVERED");
  const [lastSeenAt, setLastSeenAt] = useState("");
  const [lastSeenLocation, setLastSeenLocation] = useState("");
  const [distanceKm, setDistanceKm] = useState("");
  const [notes, setNotes] = useState("");
  const [stateFilter, setStateFilter] = useState<TrackableState | "ALL">("ALL");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mapTrackableId, setMapTrackableId] = useState("ALL");
  const [importing, setImporting] = useState(false);
  const labels: Record<TrackableState, string> = { OWNED: "Owned", DISCOVERED: "Discovered", RETRIEVED: "Retrieved", DROPPED: "Dropped", VISITED: "Visited", MISSING: "Missing" };
  const filterValues = ["ALL", ...Object.keys(labels)] as Array<TrackableState | "ALL">;
  const visible = useMemo(() => trackables.data.trackables.filter((item) => stateFilter === "ALL" || item.state === stateFilter), [stateFilter, trackables.data.trackables]);
  const mapFilterItems = useMemo(() => ["ALL", ...trackables.data.trackables.map((item) => item.id)], [trackables.data.trackables]);
  const mapFilterLabels = useMemo(() => new Map(trackables.data.trackables.map((item) => [item.id, item.trackingCode])), [trackables.data.trackables]);

  function reset() {
    setTrackingCode(""); setName(""); setState("DISCOVERED"); setLastSeenAt(""); setLastSeenLocation(""); setDistanceKm(""); setNotes(""); setEditingId(null);
  }

  function edit(item: MobileTrackable) {
    setEditingId(item.id); setTrackingCode(item.trackingCode); setName(item.name); setState(item.state); setLastSeenAt(item.lastSeenAt?.slice(0, 10) ?? ""); setLastSeenLocation(item.lastSeenLocation ?? ""); setDistanceKm(item.distanceKm == null ? "" : String(item.distanceKm)); setNotes(item.notes ?? "");
  }

  async function save() {
    if (!trackingCode.trim() || !name.trim() || busy) return;
    setBusy(true); setActionError(null);
    try {
      await apiFetch(apiBaseUrl, editingId ? `/trackables/${editingId}` : "/trackables", token, { method: editingId ? "PATCH" : "POST", body: JSON.stringify({ trackingCode: trackingCode.trim(), name: name.trim(), state, lastSeenAt: lastSeenAt || null, lastSeenLocation: lastSeenLocation.trim() || null, distanceKm: distanceKm.trim() ? Number(distanceKm) : null, notes: notes.trim() || null }) });
      reset(); await trackables.refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not save trackable");
    } finally { setBusy(false); }
  }

  function remove(item: MobileTrackable) {
    Alert.alert("Remove trackable?", `${item.trackingCode} will be removed from your logbook.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void (async () => {
        setBusy(true); setActionError(null);
        try { await apiFetch(apiBaseUrl, `/trackables/${item.id}`, token, { method: "DELETE" }); if (editingId === item.id) reset(); await trackables.refresh(); }
        catch (error) { setActionError(error instanceof Error ? error.message : "Could not remove trackable"); }
        finally { setBusy(false); }
      })() }
    ]);
  }

  async function importHistory() {
    if (importing) return;
    setImporting(true);
    try {
      await pickAndUploadDocument("trackable", {
        pick: (options) => DocumentPicker.getDocumentAsync(options),
        createFile: (uri) => new File(uri),
        request: (path, body) => apiFetch(apiBaseUrl, path, token, { method: "POST", body }),
        refresh: async () => {
          await Promise.all([trackables.refresh(), journey.refresh()]);
        },
        onMessage: setActionError
      });
    } finally {
      setImporting(false);
    }
  }

  const visibleJourney = useMemo(() => mapTrackableId === "ALL" ? journey.data.points : journey.data.points.filter((point) => point.trackableId === mapTrackableId), [journey.data.points, mapTrackableId]);
  const sections = useMemo(() => [{ key: "trackable-logbook", title: "Logbook", subtitle: `${visible.length.toLocaleString()} shown`, data: visible }], [visible]);

  return (
    <SectionList
      style={styles.content}
      contentContainerStyle={[styles.contentInner, styles.virtualListInner]}
      sections={sections}
      ListHeaderComponent={(
        <View style={styles.virtualListHeader}>
          <PageTitle eyebrow="Trackable logbook" title="Trackables" />
          <Text style={styles.muted}>Record what you own, what you have found, and where each item was last seen.</Text>
          <StatGrid rows={[["Total", trackables.data.summary.total], ["Owned", trackables.data.summary.byState.OWNED ?? 0], ["In the wild", (trackables.data.summary.byState.DROPPED ?? 0) + (trackables.data.summary.byState.VISITED ?? 0)], ["Needs a look", trackables.data.summary.stuck]]} />
          <Panel title={editingId ? "Edit trackable" : "Add a trackable"} subtitle="Use the code printed on the item.">
            <Field label="Tracking code" value={trackingCode} onChangeText={setTrackingCode} autoCapitalize="characters" placeholder="TB1234" />
            <Field label="Name" value={name} onChangeText={setName} placeholder="A red geocoin" />
            <Text style={styles.fieldLabel}>State</Text>
            <Segmented values={(Object.keys(labels) as TrackableState[]).map((item) => labels[item])} active={labels[state]} onPress={(value) => { const next = (Object.keys(labels) as TrackableState[]).find((item) => labels[item] === value); if (next) setState(next); }} />
            <Field label="Last seen date" value={lastSeenAt} onChangeText={setLastSeenAt} placeholder="YYYY-MM-DD" />
            <Field label="Last-seen location" value={lastSeenLocation} onChangeText={setLastSeenLocation} placeholder="GC7ABC or Stockholm" />
            <Field label="Distance (km)" value={distanceKm} onChangeText={setDistanceKm} keyboardType="numeric" />
            <Field label="Notes" value={notes} onChangeText={setNotes} multiline placeholder="Who has it, or where it is headed" />
            <PrimaryButton label={busy ? "Saving..." : editingId ? "Save changes" : "Add trackable"} onPress={() => void save()} />
            {editingId ? <SecondaryButton label="Cancel edit" onPress={reset} /> : null}
            {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
          </Panel>
          <Panel title="Import movement history" subtitle="Geocaching or GSAK GPX, ZIP/KMZ, CSV, KML, or API JSON.">
            <Text style={styles.muted}>Journey cache details stay with your private movement history; matching cache records are linked from your archive.</Text>
            <PrimaryButton label={importing ? "Importing..." : "Choose history export"} onPress={() => void importHistory()} />
          </Panel>
          <Panel title="Movement map" subtitle={journey.data.total ? `${visibleJourney.length} movement points` : "Import a journey to see its path."}>
            <FlatList
              horizontal
              data={mapFilterItems}
              keyExtractor={(value) => value}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.horizontalFilterContent}
              renderItem={({ item: value }) => {
                const active = mapTrackableId === value;
                const label = value === "ALL" ? "All" : mapFilterLabels.get(value) ?? value;
                return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => setMapTrackableId(value)} style={[styles.trackableFilterButton, active && styles.trackableFilterButtonActive]}><Text style={[styles.trackableFilterText, active && styles.trackableFilterTextActive]}>{label}</Text></Pressable>;
              }}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={5}
              removeClippedSubviews
            />
            <NativeTrackableMap points={visibleJourney} />
            {journey.data.truncated ? <Text style={styles.trackableWarning}>Map is showing the newest 20,000 of {journey.data.total.toLocaleString()} movement points. The full history remains in your logbook export.</Text> : null}
            {journey.data.unmapped > 0 ? <Text style={styles.muted}>{journey.data.unmapped} movement points have no coordinates.</Text> : null}
          </Panel>
        </View>
      )}
      ListFooterComponent={<LoadState loading={trackables.loading || journey.loading} error={trackables.error || journey.error} />}
      keyExtractor={(item) => item.id}
      renderSectionHeader={({ section }) => (
        <View style={styles.virtualSectionHeader}>
          <Text style={styles.panelTitle}>{section.title}</Text>
          <Text style={styles.muted}>{section.subtitle}</Text>
          <View style={styles.trackableFilter}>{filterValues.map((value) => {
            const active = stateFilter === value;
            const label = value === "ALL" ? "All" : labels[value];
            return <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => setStateFilter(value)} style={[styles.trackableFilterButton, active && styles.trackableFilterButtonActive]}><Text style={[styles.trackableFilterText, active && styles.trackableFilterTextActive]}>{label}</Text></Pressable>;
          })}</View>
        </View>
      )}
      renderItem={({ item }) => (
        <View style={styles.virtualRow}><View style={styles.trackableRow}><View style={styles.flex}><Text style={styles.rowTitle}>{item.name}</Text><Text style={styles.trackableCode}>{item.trackingCode}</Text><Text style={styles.muted}>{labels[item.state]} · {item.lastSeenAt ? dateText(item.lastSeenAt) : "No last-seen date"}{item.lastSeenLocation ? ` · ${item.lastSeenLocation}` : ""}{item.distanceKm != null ? ` · ${item.distanceKm} km` : ""}</Text>{item.stuck ? <Text style={styles.trackableWarning}>Last seen over 90 days ago</Text> : null}{item.notes ? <Text style={styles.muted}>{item.notes}</Text> : null}</View><View style={styles.trackableActions}><SecondaryButton label="Edit" onPress={() => edit(item)} /><SecondaryButton label="Remove" danger onPress={() => remove(item)} /></View></View></View>
      )}
      renderSectionFooter={({ section }) => section.data.length > 0 ? null : <Text style={styles.virtualEmpty}>{trackables.data.trackables.length ? "No trackables match this state." : "Your logbook is empty. Add your first trackable above."}</Text>}
      ListFooterComponentStyle={styles.virtualListFooter}
      stickySectionHeadersEnabled={false}
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      updateCellsBatchingPeriod={50}
      windowSize={7}
      removeClippedSubviews
      showsVerticalScrollIndicator={false}
    />
  );
}

function UploadScreen({ apiBaseUrl, token, userId, incoming, handled, onQueued }: { onQueued: (id: string) => void; apiBaseUrl: string; token: string; userId: string; incoming: IncomingMysteryShare | null; handled: (id: number) => void }) {
  const [inbox, setInbox] = useState<Awaited<ReturnType<typeof openImportInbox>>>();
  const [files, setFiles] = useState<UploadAsset[]>([]);
  const [saving, setSaving] = useState(false);
  const alive = useRef(true);
  const [fileError, setFileError] = useState("");
  const [retryAsset, setRetryAsset] = useState<UploadAsset>();
  useEffect(() => {
    let active = true;
    void openImportInbox(apiBaseUrl, userId).then(box => {
      if (active) { setFiles(box.list()); setInbox(box); }
    }).catch(() => { if (active) setFileError("Could not open the offline inbox."); });
    return () => { active = false; };
  }, [apiBaseUrl, userId]);
  const [{ review, busy, message }, setImportState] = useState<CacheImportState>({ review: null, busy: null, message: null });
  const [flow] = useState(() => createCacheImportFlow({
    pick: DocumentPicker.getDocumentAsync,
    createFile: (uri) => new File(uri)
  }, setImportState, onQueued));
  const imports = useImports(apiBaseUrl, token);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; flow.dispose(); };
  }, [flow]);

  useEffect(() => {
    if (!hasActiveImports(imports.data.imports)) return;
    const interval = setInterval(() => {
      void imports.refresh();
    }, 3000);
    return () => clearInterval(interval);
  }, [imports.data.imports]);

  function request<T>(path: string, body: FormData, signal?: AbortSignal) {
    return apiFetch<T>(apiBaseUrl, path, token, { method: "POST", body, signal });
  }

  async function previewFile(asset: UploadAsset) {
    setRetryAsset(undefined);
    await flow.choose(async <T,>(path: string, body: FormData, signal?: AbortSignal) => {
      try { return await request<T>(path, body, signal); }
      catch (error) {
        if (path === "/imports/preview" && !signal?.aborted && !(error instanceof ApiError)) setRetryAsset(asset);
        throw error;
      }
    }, asset);
  }

  useEffect(() => {
    if (!retryAsset || busy || saving || review) return;
    let active = true;
    const timer = setInterval(async () => {
      if (AppState.currentState !== "active") return;
      try {
        await apiFetchWithTimeout(apiBaseUrl, "/auth/me", token);
        if (active) void previewFile(retryAsset);
      } catch { /* Keep the local copy until the connection returns. */ }
    }, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [retryAsset, busy, saving, review, apiBaseUrl, token]);

  async function saveFiles(share?: IncomingMysteryShare) {
    if (!inbox || saving || busy) return;
    setSaving(true);
    setFileError("");
    try {
      const assets = share?.files ?? (await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })).assets;
      if (!assets?.length || !alive.current) return;
      const before = new Set(files.map(item => item.uri));
      await inbox.add(assets);
      if (!alive.current) return;
      if (share) handled(share.id);
      const first = inbox.list().find(item => !before.has(item.uri));
      if (first && !review) await previewFile(first);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Could not save files.");
    } finally {
      setFiles(inbox.list());
      setSaving(false);
    }
  }

  function removeFile(asset: UploadAsset) {
    if (!inbox) return;
    try {
      if (alive.current && retryAsset?.uri === asset.uri) setRetryAsset(undefined);
      inbox.remove(asset);
      if (alive.current) setFiles(inbox.list());
    } catch { if (alive.current) setFileError("Could not remove local file."); }
  }

  async function confirmImport() {
    if (!review || !await flow.confirm(request)) return;
    removeFile(review.asset);
    if (alive.current) void imports.refresh().catch(() => undefined);
  }

  return (
    <>
      <PageTitle eyebrow="Import pipeline" title="Upload cache data" />
      <Panel title="Import a GPX or ZIP">
        {incoming?.files && <>
          <SecondaryButton label={`Save ${incoming.files.length} shared file(s) to this account`} disabled={saving || !!busy || !inbox} onPress={() => void saveFiles(incoming)} />
          <SecondaryButton label="Dismiss share" disabled={saving} onPress={() => handled(incoming.id)} />
        </>}
        <SecondaryButton label={saving ? "Saving…" : "Choose files"} disabled={saving || !!busy || !inbox} onPress={() => void saveFiles()} />
        <Text style={styles.muted}>Files stay on this device until queued or removed. Review saved files when online. Previews expire after 15 minutes.</Text>
        {retryAsset && <>
          <Text style={styles.note}>Waiting for a connection to review {retryAsset.name}. Keep this screen open to retry automatically.</Text>
          <SecondaryButton label="Stop automatic retry" onPress={() => setRetryAsset(undefined)} />
        </>}
        {fileError ? <Text style={styles.danger}>{fileError}</Text> : null}
        {files.filter(item => item.uri !== review?.asset.uri).map(item => <View key={item.uri}>
          <Text style={styles.rowTitle}>{item.name}</Text>
          <SecondaryButton label="Review" disabled={saving || !!busy || !!review} onPress={() => void previewFile(item)} />
          <SecondaryButton label="Remove from device" disabled={saving || !!busy} onPress={() => removeFile(item)} />
        </View>)}
        {busy === "reading" ? <>
          <Text style={styles.muted} accessibilityLiveRegion="polite">Reading file…</Text>
          <SecondaryButton label="Cancel" onPress={flow.cancel} />
        </> : null}
        {review ? <>
          <Text style={styles.rowTitle}>{review.asset.name}</Text>
          <Text style={styles.muted} accessibilityLiveRegion="polite">{formatCacheImportPreview(review.preview)}</Text>
          <Text style={styles.fieldLabel}>What does the file contain?</Text>
          <Segmented
            values={CACHE_IMPORT_MODES.map(({ label }) => label)}
            active={CACHE_IMPORT_MODES.find(({ value }) => value === review.mode)?.label ?? ""}
            disabled={busy !== null}
            onPress={(label) => flow.setMode(CACHE_IMPORT_MODES.find((option) => option.label === label)?.value ?? null)}
          />
          <PrimaryButton label={busy === "uploading" ? "Uploading…" : "Queue import"} disabled={busy !== null || !review.mode} onPress={() => void confirmImport()} />
          <SecondaryButton label="Cancel" disabled={busy !== null} onPress={flow.cancel} />
        </> : null}
        {message ? <Text style={message.isError ? styles.danger : styles.note} accessibilityLiveRegion="polite">{message.text}</Text> : null}
      </Panel>
      <Panel title="Latest imports"><ImportRows imports={imports.data.imports.slice(0, 8)} /></Panel>
      <LoadState loading={imports.loading} error={imports.error} />
    </>
  );
}

function ImportsScreen({ apiBaseUrl, token, onNavigate, onQueued }: {
  apiBaseUrl: string; token: string; onNavigate: (screen: ScreenId) => void; onQueued: (id: string) => void;
}) {
  const { data, loading, error, refresh } = useImports(apiBaseUrl, token);
  const hub = useApi<ImportHub>(apiBaseUrl, token, "/imports/hub", { sources: [], total: 0, issues: [] });
  const [retrying, setRetrying] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  async function retry(id: string) {
    if (retrying) return;
    setRetrying(id);
    setRetryError(null);
    try {
      await apiFetch(apiBaseUrl, `/imports/${encodeURIComponent(id)}/retry`, token, { method: "POST" });
      onQueued(id);
      await refresh();
    } catch (cause) {
      setRetryError(cause instanceof Error ? cause.message : "Could not retry the import.");
    } finally {
      setRetrying(null);
    }
  }
  const wasImporting = useRef(false);
  useEffect(() => {
    if (!hasActiveImports(data.imports)) {
      if (wasImporting.current) void hub.refresh();
      wasImporting.current = false;
      return;
    }
    wasImporting.current = true;
    const interval = setInterval(() => {
      void refresh();
    }, 3000);
    return () => clearInterval(interval);
  }, [data.imports]);
  return <><PageTitle eyebrow="Import history" title="Data hub" />
    <PrimaryButton label="Refresh" onPress={() => { void refresh(); void hub.refresh(); }} />
    <Panel title="Add data">
      <SecondaryButton label="GPX, ZIP and saved files" onPress={() => onNavigate("upload")} />
      <SecondaryButton label="Mystery listings" onPress={() => onNavigate("mysteries")} />
      <SecondaryButton label="Trackable journeys" onPress={() => onNavigate("trackables")} />
    </Panel>
    <Panel title="Last successful imports">
      {hub.data.sources?.map(item => <Text style={styles.note} key={item.source}>{item.source.replaceAll("_", " ")} · {new Date(item.lastSync).toLocaleString()}</Text>)}
      <LoadState loading={hub.loading} error={hub.error} />
    </Panel>
    <Panel title={`Missing information · ${hub.data.total}`} subtitle="Import a fresh GPX or open a listing and share it to Mysteries. Some listings have no hint.">
      {hub.data.issues?.map(item => <Pressable key={item.code} onPress={() => void Linking.openURL("https://coord.info/" + encodeURIComponent(item.code))}>
        <Text style={styles.note}>{item.code} · {item.missing.join(", ")}</Text>
      </Pressable>)}
      {hub.data.total > hub.data.issues?.length && <Text style={styles.muted}>Showing the first {hub.data.issues.length} caches.</Text>}
    </Panel>
    <Panel title="Imports"><ImportRows imports={data.imports} onRetry={retry} retrying={retrying} /></Panel><LoadState loading={loading} error={retryError ?? error} /></>;
}

function ChallengesScreen({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const [checkers, setCheckers] = useState<ChallengeChecker[]>([]);
  const [accountUsername, setAccountUsername] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ChallengeResult>>({});
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batching, setBatching] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ checkers: ChallengeChecker[]; username: string }>(apiBaseUrl, "/challenge-checkers", token);
      setCheckers(data.checkers);
      setAccountUsername(data.username);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load challenge checkers");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [apiBaseUrl, token]);

  async function run(checker: ChallengeChecker) {
    setBusyId(checker.id);
    setError(null);
    try {
      const result = await apiFetch<ChallengeResult>(apiBaseUrl, `/challenge-checkers/${encodeURIComponent(checker.id)}/run`, token, { method: "POST" });
      setResults((current) => ({ ...current, [checker.id]: result }));
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not run ${checker.gcCode ?? checker.name}`);
    } finally {
      setBusyId(null);
    }
  }

  async function runAll(targets: ChallengeChecker[]) {
    if (!targets.length || batching || busyId) return;
    setBatching(true);
    setError(null);
    setBatchProgress({ done: 0, total: targets.length });
    let completed = 0;
    const failures: string[] = [];
    for (const checker of targets) {
      try {
        const result = await apiFetch<ChallengeResult>(apiBaseUrl, `/challenge-checkers/${encodeURIComponent(checker.id)}/run`, token, { method: "POST" });
        setResults((current) => ({ ...current, [checker.id]: result }));
      } catch {
        failures.push(checker.gcCode ?? checker.name);
      } finally {
        completed += 1;
        setBatchProgress({ done: completed, total: targets.length });
      }
    }
    if (failures.length) setError(`Could not run ${failures.length} checker${failures.length === 1 ? "" : "s"}: ${failures.join(", ")}`);
    setBatching(false);
    setBatchProgress(null);
  }

  async function togglePublish(checker: ChallengeChecker) {
    setBusyId(checker.id);
    setError(null);
    try {
      const data = await apiFetch<{ checker: ChallengeChecker }>(apiBaseUrl, `/challenge-checkers/${encodeURIComponent(checker.id)}/publish`, token, {
        method: "PATCH",
        body: JSON.stringify({ published: !checker.publishedAt })
      });
      setCheckers((current) => current.map((item) => item.id === checker.id ? data.checker : item));
      setNotice(data.checker.publishedAt ? "Published. Share the public link as proof." : "Unpublished. The public link no longer works.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update sharing");
    } finally {
      setBusyId(null);
    }
  }

  async function copyPublicLink(checker: ChallengeChecker) {
    if (!checker.gcCode) return;
    const url = publicChallengeUrl(apiBaseUrl, accountUsername, checker.gcCode);
    const ok = await Clipboard.setStringAsync(url).then(() => true).catch(() => false);
    setNotice(ok ? "Public link copied. Paste it in your log to prove the result." : url);
  }

  function openPublicLink(checker: ChallengeChecker) {
    if (!checker.gcCode) return;
    void Linking.openURL(publicChallengeUrl(apiBaseUrl, accountUsername, checker.gcCode));
  }

  async function copyProof(checkerId: string) {
    const result = results[checkerId];
    if (!result) return;
    const ok = await Clipboard.setStringAsync(result.proofText).then(() => true).catch(() => false);
    setNotice(ok ? "Proof text copied. Paste it in your log." : "Could not copy automatically.");
  }

  const normalizedQuery = query.trim().toLowerCase();
  const visible = normalizedQuery
    ? checkers.filter((checker) => [checker.gcCode, checker.name, checker.description].some((value) => value?.toLowerCase().includes(normalizedQuery)))
    : checkers;
  const qualified = Object.values(results).filter((result: ChallengeResult) => result.passed).length;
  const published = checkers.filter((checker) => checker.publishedAt).length;
  const busy = busyId !== null || batching;

  return (
    <>
      <PageTitle eyebrow="Proof from your own data" title="Challenges" />
      <Text style={styles.muted}>Check-only on mobile. Create and edit checkers on the website, then run them here against your imported finds.</Text>
      <StatGrid rows={[["Checkers", checkers.length], ["Qualified", qualified], ["Published", published], ["With result", Object.keys(results).length]]} />
      <Panel title="Find a checker" subtitle={checkers.length ? `Showing ${visible.length} of ${checkers.length}` : "Checkers you save on the website appear here."}>
        <Field label="Search" value={query} onChangeText={setQuery} autoCapitalize="none" placeholder="GC code or name" />
        <View style={styles.actionRow}>
          <View style={styles.flex}><SecondaryButton label="Refresh" onPress={() => void load()} /></View>
          <View style={styles.flex}><SecondaryButton label={batchProgress ? `Running ${batchProgress.done}/${batchProgress.total}…` : `Run all (${checkers.length})`} onPress={() => void runAll(checkers)} /></View>
        </View>
        {batchProgress ? <Text style={styles.muted}>Running {batchProgress.done} of {batchProgress.total}…</Text> : null}
      </Panel>
      {notice ? <Text style={styles.note}>{notice}</Text> : null}
      {visible.map((checker) => {
        const result = results[checker.id];
        const isBusy = busyId === checker.id;
        const isPublished = Boolean(checker.publishedAt);
        return (
          <View key={checker.id} style={styles.panel}>
            <Text style={styles.eyebrow}>{checker.gcCode || "Unlinked checker"}</Text>
            <Text style={styles.panelTitle}>{checker.name}</Text>
            {checker.description ? <Text style={styles.muted}>{checker.description}</Text> : null}
            <View style={styles.challengeStatusRow}>
              <Text style={[styles.statusPill, result?.passed && styles.statusPillComplete, result && !result.passed && styles.statusPillFailed]}>
                {result ? (result.passed ? "QUALIFIED" : "NOT YET") : "NOT RUN"}
              </Text>
              {isPublished ? <Text style={styles.muted}>Published</Text> : null}
            </View>
            <PrimaryButton label={isBusy ? "Running…" : result ? "Run again" : "Run checker"} onPress={() => { if (!busy) void run(checker); }} />
            <View style={styles.actionRow}>
              <View style={styles.flex}><SecondaryButton label={isPublished ? "Unpublish" : "Publish result"} onPress={() => { if (!busy) void togglePublish(checker); }} /></View>
              {isPublished && checker.gcCode ? <View style={styles.flex}><SecondaryButton label="Copy public link" onPress={() => void copyPublicLink(checker)} /></View> : null}
            </View>
            {isPublished && checker.gcCode ? <SecondaryButton label="Open public result" onPress={() => openPublicLink(checker)} /> : null}
            {result ? (
              <View style={styles.challengeResult}>
                {result.rules.map((rule, index) => (
                  <View key={index} style={styles.challengeRule}>
                    <Text style={styles.rowTitle}>{rule.passed ? "✓ " : "× "}{rule.label}</Text>
                    <Text style={styles.muted}>{rule.current.toLocaleString()} / {rule.required.toLocaleString()}</Text>
                    <Text style={styles.muted}>{rule.detail}</Text>
                    {rule.evidence.slice(0, 5).map((row, rowIndex) => (
                      <Pressable key={`${row.gcCode}-${row.date}-${rowIndex}`} onPress={() => void Linking.openURL(`https://coord.info/${row.gcCode}`)}>
                        <Text style={styles.linkText}>{row.date} · {row.gcCode} · {row.name}</Text>
                      </Pressable>
                    ))}
                    {rule.evidence.length > 5 ? <Text style={styles.muted}>+ {rule.evidence.length - 5} more on the website result</Text> : null}
                  </View>
                ))}
                <Text style={styles.sectionLabel}>Proof for your log</Text>
                <Text selectable style={styles.proofBox}>{result.proofText}</Text>
                <SecondaryButton label="Copy proof" onPress={() => void copyProof(checker.id)} />
                <Text style={styles.muted}>Checked {dateText(result.checkedAt)}{result.dataUpdatedAt ? ` · data updated ${dateText(result.dataUpdatedAt)}` : ""}</Text>
              </View>
            ) : null}
          </View>
        );
      })}
      {!loading && !checkers.length ? <Text style={styles.note}>No saved checkers yet. Create one on the website and it will appear here for checking.</Text> : null}
      {!loading && checkers.length > 0 && !visible.length ? <Text style={styles.note}>No challenge caches match “{query}”.</Text> : null}
      <LoadState loading={loading} error={error} />
    </>
  );
}

function ProfileScreen({ apiBaseUrl, token, onLogout }: { apiBaseUrl: string; token: string; onLogout: () => void }) {
  const profile = useApi<{ profile: any }>(apiBaseUrl, token, "/profile", { profile: null });
  const [gcUsername, setGcUsername] = useState("");
  const [homeLatitude, setHomeLatitude] = useState("");
  const [homeLongitude, setHomeLongitude] = useState("");
  const [timeZone, setTimeZone] = useState(defaultTimeZone);
  const [ftfTerms, setFtfTerms] = useState(defaultFtfTerms.join("\n"));
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const p = profile.data.profile;
    if (!p) return;
    setGcUsername(p.gcUsername ?? "");
    setHomeLatitude(p.homeLatitude == null ? "" : String(p.homeLatitude));
    setHomeLongitude(p.homeLongitude == null ? "" : String(p.homeLongitude));
    setTimeZone(p.timeZone ?? defaultTimeZone);
    setFtfTerms(Array.isArray(p.ftfDetectionTerms) ? p.ftfDetectionTerms.join("\n") : defaultFtfTerms.join("\n"));
  }, [profile.data.profile]);
  async function save() {
    try {
      await apiFetch<{ profile: any }>(apiBaseUrl, "/profile", token, { method: "PUT", body: JSON.stringify({ gcUsername, homeLatitude: parseOptionalNumber(homeLatitude), homeLongitude: parseOptionalNumber(homeLongitude), timeZone, ftfDetectionTerms: ftfTerms.split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean) }) });
      setMessage("Profile saved.");
      await profile.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save profile");
    }
  }
  return (
    <>
      <PageTitle eyebrow="Per-user ownership" title="Geocaching profile" />
      <Panel title="Profile"><Field label="Geocaching username" value={gcUsername} onChangeText={setGcUsername} /><Field label="Home latitude" value={homeLatitude} onChangeText={setHomeLatitude} keyboardType="numeric" /><Field label="Home longitude" value={homeLongitude} onChangeText={setHomeLongitude} keyboardType="numeric" /><Field label="Time zone" value={timeZone} onChangeText={setTimeZone} /><Field label="FTF auto-detect phrases" value={ftfTerms} onChangeText={setFtfTerms} multiline /><PrimaryButton label="Save profile" onPress={save} /></Panel>
      {message ? <Text style={styles.note}>{message}</Text> : null}
      <Panel title="Account" subtitle="Your imported data remains on the selected Geostats server.">
        <SecondaryButton label="Sign out of Geostats" onPress={onLogout} danger />
      </Panel>
      <LoadState loading={profile.loading} error={profile.error} />
    </>
  );
}

async function countryFlagCodeForScratch(countryName: string) {
  const territory = worldTerritory(countryName);
  if (territory) return territory.alpha2?.toLowerCase() ?? null;
  const key = countryNameKey(countryName);
  const cached = countryFlagCodeCache.get(key);
  if (cached) return cached;

  const request = loadScratchGeoJson(COUNTRY_GEOJSON_URL)
    .then((geoJson) => {
      const feature = geoJson.features.find((candidate) =>
        countryNameKey(String(candidate.properties?.name ?? "")) === key
      );
      const countryCode = String(countryCodeOverride(countryName)?.alpha2 ?? feature?.properties?.["ISO3166-1-Alpha-2"] ?? "").trim().toLowerCase();
      return /^[a-z]{2}$/.test(countryCode) ? countryCode : null;
    })
    .catch(() => {
      countryFlagCodeCache.delete(key);
      return null;
    });
  countryFlagCodeCache.set(key, request);
  return request;
}

function badgeTierSummary(badges: Array<{ current: number | null; thresholds: number[] }>) {
  const counts = badgeTiers.map(() => 0);
  badges.forEach((badge) => {
    const index = achievedIndex(badge);
    if (index >= 0) counts[index] = (counts[index] ?? 0) + 1;
  });
  return badgeTiers.map((tier, index) => ({ tier, count: counts[index] ?? 0 })).reverse();
}

function MysteriesScreen({ incomingShare, onIncomingShareHandled, apiBaseUrl, token, userId, onRequestScrollTop }: { incomingShare: IncomingMysteryShare | null; onIncomingShareHandled: (id: number) => void; apiBaseUrl: string; token: string; userId: string; onRequestScrollTop: () => void }) {
  const [caches, setCaches] = useState<MysteryCache[]>([]);
  const [ready, setReady] = useState(false);
  const latestMysteries = useRef({ caches, ready, accountLoaded: false });
  const serverSnapshots = useRef(new Map<string, string>());
  const syncMetadata = useRef(new Map<string, MysterySyncMetadata>());
  const persistedMysteriesFingerprint = useRef<string | null>(null);
  const activeMysteryNamespace = useRef("");
  const loadedMysteryNamespace = useRef("");
  const [accountLoaded, setAccountLoaded] = useState(false);
  const [ownedLoadAttempt, setOwnedLoadAttempt] = useState(0);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setOwnedLoadAttempt((attempt) => attempt + 1);
    });
    return () => subscription.remove();
  }, []);
  const [syncAttempt, setSyncAttempt] = useState(0);
  const sendingMysteries = useRef(new Map<string, string>());
  const blockedMysteries = useRef(new Map<string, string>());
  const [selectedId, setSelectedId] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | MysteryStatus>("all");
  const [query, setQuery] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [importingMysteries, setImportingMysteries] = useState(false);
  const mysteryImportInFlight = useRef(false);
  const [cacheLink, setCacheLink] = useState("");
  const [lookingUpCache, setLookingUpCache] = useState(false);
  const [browserGcCode, setBrowserGcCode] = useState("");
  const browserCaptureNamespace = useRef("");
  const [showImportOptions, setShowImportOptions] = useState(false);
  const linkImportInFlight = useRef(false);
  const incomingShareHandled = useRef<number | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [gcCode, setGcCode] = useState("");
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [country, setCountry] = useState("");
  const [published, setPublished] = useState("");
  const [attemptText, setAttemptText] = useState("");
  const [attemptState, setAttemptState] = useState<CheckState>("unchecked");
  const [aiCheckerMode, setAiCheckerMode] = useState<MysteryAiCheckerMode>(DEFAULT_MYSTERY_AI_CHECKER_MODE);
  const [clue, setClue] = useState("");
  const [showListing, setShowListing] = useState(false);
  const [shareQuery, setShareQuery] = useState("");
  const [users, setUsers] = useState<AppUser[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  latestMysteries.current = { caches, ready, accountLoaded };

  function rememberServerSnapshot(cache: MysteryCache, revision: number, serialized: string) {
    if (revision < (syncMetadata.current.get(cache.id)?.revision ?? 0)) return;
    serverSnapshots.current.set(cache.id, serialized);
    syncMetadata.current.set(cache.id, {
      revision,
      fingerprint: snapshotFingerprint(serialized),
      fields: mysteryFieldFingerprints(cache, snapshotFingerprint)
    });
    void writeMysterySyncMetadata(apiBaseUrl, userId, syncMetadata.current);
  }

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const namespace = mysteryStorageNamespace(apiBaseUrl, userId);
    const identityChanged = activeMysteryNamespace.current !== namespace;
    if (identityChanged) {
      activeMysteryNamespace.current = namespace;
      loadedMysteryNamespace.current = "";
      latestMysteries.current = { caches: [], ready: false, accountLoaded: false };
      serverSnapshots.current.clear();
      syncMetadata.current.clear();
      sendingMysteries.current.clear();
      blockedMysteries.current.clear();
      persistedMysteriesFingerprint.current = null;
      setCaches([]);
      setBrowserGcCode("");
      browserCaptureNamespace.current = "";
      setSelectedId("");
      setDetailOpen(false);
      setAccountLoaded(false);
      setReady(false);
    }
    void (async () => {
      const [local, storedMetadata] = await Promise.all([
        readMysteries(apiBaseUrl, userId),
        readMysterySyncMetadata(apiBaseUrl, userId)
      ]);
      if (!active || activeMysteryNamespace.current !== namespace) return;
      persistedMysteriesFingerprint.current = snapshotFingerprint(JSON.stringify(local.filter((cache) => !cache.sharedBy)));
      loadedMysteryNamespace.current = namespace;
      if (identityChanged || !syncMetadata.current.size) {
        syncMetadata.current = storedMetadata;
      }
      if (identityChanged || !latestMysteries.current.ready) {
        setCaches(local);
        setSelectedId(local[0]?.id ?? "");
        setReady(true);
      }
      const startingCaches = latestMysteries.current.ready ? latestMysteries.current.caches : local;
      const ownedAtRequest = new Map(startingCaches.filter((cache) => !cache.sharedBy).map((cache) => [
        cache.id,
        stableJsonStringify(shareableMystery(cache))
      ]));
      const knownSyncMetadata = new Map(syncMetadata.current);

      try {
        const [owned, shared] = await Promise.all([
          apiFetch<{ mysteries: OwnedMysterySnapshot[]; deletedClientIds: string[] }>(apiBaseUrl, "/mysteries/owned", token),
          apiFetch<{ mysteries: SharedMysteryGrant[] }>(apiBaseUrl, "/mysteries/shared", token).catch(() => null)
        ]);
        if (!active || activeMysteryNamespace.current !== namespace) return;
        const deletedIds = new Set(owned.deletedClientIds);
        const ownedEntries = owned.mysteries
          .filter(({ clientId, mystery }) => mystery?.id === clientId && !deletedIds.has(clientId))
          .map(({ clientId, mystery, revision, sharedWith }) => {
            const cache = {
              ...mystery,
              id: clientId,
              sharedWith: Array.isArray(sharedWith) ? sharedWith : []
            };
            return { cache, revision, serialized: stableJsonStringify(shareableMystery(cache)) };
          });
        const available = latestMysteries.current.ready ? latestMysteries.current.caches : local;
        const localByCode = new Map<string, MysteryCache[]>();
        for (const cache of available) {
          if (cache.sharedBy || deletedIds.has(cache.id)) continue;
          const code = cache.gcCode.trim().toUpperCase();
          localByCode.set(code, [...(localByCode.get(code) ?? []), cache]);
        }
        const canonicalIds = new Map<string, string>();
        let conflicts = 0;
        const reconciledOwned = ownedEntries.map(({ cache: server, revision, serialized }) => {
          const code = server.gcCode.toUpperCase();
          const localMatches = localByCode.get(code) ?? [];
          localByCode.delete(code);
          let reconciled = server;
          for (const device of localMatches.sort((left, right) => Number(right.id === server.id) - Number(left.id === server.id))) {
            canonicalIds.set(device.id, server.id);
            const content = shareableMystery(device);
            const current = stableJsonStringify(content);
            const metadata = knownSyncMetadata.get(device.id);
            const fingerprint = metadata?.fields ? snapshotFingerprint(current) : snapshotFingerprint(JSON.stringify(content));
            const unchanged = device.id === server.id && (current === serialized ||
              (metadata && fingerprint === metadata.fingerprint && ownedAtRequest.get(device.id) === current));
            if (unchanged) {
              reconciled = { ...reconciled, syncConflicts: device.syncConflicts };
            } else if (device.id === server.id && metadata?.revision === revision) {
              reconciled = { ...device, sharedWith: server.sharedWith };
            } else {
              reconciled = mergeDeviceMystery(reconciled, device, snapshotFingerprint, metadata?.fields);
            }
          }
          if (reconciled.syncConflicts) conflicts++;
          rememberServerSnapshot(server, revision, serialized);
          return reconciled;
        });
        const localOnly = [...localByCode.values()].map(([first, ...duplicates]) =>
          duplicates.reduce((cache, duplicate) => {
            canonicalIds.set(duplicate.id, first.id);
            return mergeDeviceMystery(cache, duplicate, snapshotFingerprint);
          }, first)
        );
        const sharedCaches = shared
          ? shared.mysteries.flatMap((grant) => {
              if (!isSafeMysterySnapshot(grant?.mystery) || typeof grant.workspaceId !== "string"
                || typeof grant.owner?.id !== "string" || typeof grant.owner.username !== "string") return [];
              return [{
                ...grant.mystery,
                ...normalizeMysteryListing(grant.mystery),
                attempts: grant.mystery.attempts ?? [],
                image: safeRecipientMysteryImage(grant.mystery.image),
                sharedBy: grant.owner,
                sharedWith: Array.isArray(grant.sharedWith)
                  ? grant.sharedWith.filter((user) => typeof user?.id === "string" && typeof user.username === "string")
                  : [],
                sharedWorkspaceId: grant.workspaceId
              }];
            })
          : available.filter((cache) => cache.sharedBy);
        const next = [...reconciledOwned, ...localOnly, ...sharedCaches];
        latestMysteries.current = { caches: next, ready: true, accountLoaded: true };
        setCaches(next);
        setSelectedId((selected) => {
          const id = canonicalIds.get(selected) ?? selected;
          return next.some((cache) => cache.id === id) ? id : "";
        });
        if (conflicts) setNotice("Review the offline edits marked in your Mystery list.");
        setAccountLoaded(true);
        setReady(true);
      } catch {
        if (!active || activeMysteryNamespace.current !== namespace) return;
        setAccountLoaded(false);
        setNotice("Could not load account mysteries. Showing device data and retrying…");
        retryTimer = setTimeout(() => setOwnedLoadAttempt((attempt) => attempt + 1), 3000);
      }
    })();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [apiBaseUrl, ownedLoadAttempt, token, userId]);

  useEffect(() => {
    const namespace = mysteryStorageNamespace(apiBaseUrl, userId);
    if (!ready || loadedMysteryNamespace.current !== namespace) return;
    const owned = caches.filter((cache) => !cache.sharedBy);
    const fingerprint = snapshotFingerprint(JSON.stringify(owned));
    if (persistedMysteriesFingerprint.current === fingerprint) return;
    const timer = setTimeout(() => {
      if (persistedMysteriesFingerprint.current === fingerprint) return;
      if (writeMysteries(apiBaseUrl, userId, owned)) {
        persistedMysteriesFingerprint.current = fingerprint;
      } else {
        setNotice("Could not save mysteries on this device.");
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [apiBaseUrl, caches, ready, userId]);

  useEffect(() => {
    const namespace = mysteryStorageNamespace(apiBaseUrl, userId);
    if (!ready || !accountLoaded || loadedMysteryNamespace.current !== namespace) return;
    const pending = caches.flatMap((cache) => {
      if (cache.sharedBy || sendingMysteries.current.has(cache.id)) return [];
      const mystery = shareableMystery(cache);
      const serialized = stableJsonStringify(mystery);
      return serverSnapshots.current.get(cache.id) === serialized || blockedMysteries.current.get(cache.id) === serialized ||
        mysterySnapshotByteLength(mystery) > MAX_MYSTERY_SNAPSHOT_BYTES
        ? [] : [{ cache, mystery, serialized }];
    });
    if (!pending.length) return;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const stillCurrent = () => mounted.current && activeMysteryNamespace.current === namespace;
    const timer = setTimeout(() => {
      let retry = false;
      let refresh = false;
      // Send a small batch so reconnecting a large library leaves room for
      // other requests and one unavailable workspace cannot stall the rest.
      void Promise.all(pending.slice(0, 4).map(async ({ cache, mystery, serialized }) => {
        const base = syncMetadata.current.get(cache.id);
        const baseRevision = base?.revision ?? 0;
        sendingMysteries.current.set(cache.id, serialized);
        try {
          const result = await apiFetch<{ revision: number; mystery: MysteryCache }>(
            apiBaseUrl,
            `/mysteries/${encodeURIComponent(cache.id)}`,
            token,
            {
              method: "PUT",
              body: JSON.stringify({ mystery, revision: baseRevision + 1, baseRevision })
            }
          );
          if (!stillCurrent()) return;
          const stored = stableJsonStringify(result.mystery);
          const authoritative = { ...result.mystery, sharedWith: cache.sharedWith };
          rememberServerSnapshot(authoritative, result.revision, stored);
          if (stored !== serialized) {
            setCaches((current) => current.map((item) => item.id !== cache.id ? item
              : mergeDeviceMystery({ ...authoritative, sharedWith: item.sharedWith }, item, snapshotFingerprint, base?.fields)));
            setNotice(`Review any offline edits for ${cache.gcCode}.`);
          }
        } catch (error) {
          if (!stillCurrent()) return;
          if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
            blockedMysteries.current.set(cache.id, serialized);
            refresh ||= error.status === 404 || error.status === 409;
            setNotice(`${cache.gcCode} is saved on this device. ${error.message}`);
          } else {
            retry = true;
            setNotice("Saved on this device. Account sync will retry.");
          }
        } finally {
          if (stillCurrent()) sendingMysteries.current.delete(cache.id);
        }
      })).then(() => {
        if (!stillCurrent()) return;
        if (refresh) setOwnedLoadAttempt((attempt) => attempt + 1);
        if (retry) retryTimer = setTimeout(() => setSyncAttempt((attempt) => attempt + 1), 5000);
        else setSyncAttempt((attempt) => attempt + 1);
      });
    }, 500);
    return () => {
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [accountLoaded, apiBaseUrl, caches, ready, syncAttempt, token, userId]);

  useEffect(() => {
    function flushLatestMysteries() {
      const latest = latestMysteries.current;
      if (!latest.ready) return;

      const owned = latest.caches.filter((cache) => !cache.sharedBy);
      const fingerprint = snapshotFingerprint(JSON.stringify(owned));
      if (persistedMysteriesFingerprint.current === fingerprint) return;
      if (writeMysteries(apiBaseUrl, userId, owned)) {
        persistedMysteriesFingerprint.current = fingerprint;
      }
    }

    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") flushLatestMysteries();
    });
    return () => {
      subscription.remove();
      flushLatestMysteries();
    };
  }, [apiBaseUrl, userId]);

  useEffect(() => {
    if (shareQuery.trim().length < 2) {
      setUsers([]);
      return;
    }
    const timer = setTimeout(() => {
      void apiFetch<{ users: AppUser[] }>(apiBaseUrl, `/auth/users?query=${encodeURIComponent(shareQuery.trim())}`, token)
        .then((result) => setUsers(result.users))
        .catch(() => setUsers([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [apiBaseUrl, shareQuery, token]);

  const visible = caches.filter((cache) => {
    const matchesFilter = filter === "all" || cache.status === filter;
    const normalized = query.trim().toLowerCase();
    return matchesFilter && (!normalized || `${cache.gcCode} ${cache.name} ${mysteryLocation(cache)} ${cache.trip ?? ""}`.toLowerCase().includes(normalized));
  });
  const selectedCache = caches.find((cache) => cache.id === selectedId);
  const selected = useMemo(() => selectedCache ? { ...selectedCache, ...normalizeMysteryListing(selectedCache) } : undefined, [selectedCache]);

  useEffect(() => {
    if (!detailOpen || selected) return;
    setDetailOpen(false);
    requestAnimationFrame(onRequestScrollTop);
  }, [detailOpen, onRequestScrollTop, selected]);

  function showMystery(cacheId: string) {
    setClue("");
    setShowListing(false);
    setSelectedId(cacheId);
    setDetailOpen(true);
    requestAnimationFrame(onRequestScrollTop);
  }

  function showMysteryList() {
    setDetailOpen(false);
    requestAnimationFrame(onRequestScrollTop);
  }

  function updateSelected(patch: Partial<MysteryCache>) {
    if (!selected || selected.sharedBy) return false;
    const latest = latestMysteries.current;
    const item = latest.caches.find(({ id }) => id === selected.id);
    if (!item || item.sharedBy) return false;
    const next = { ...item, ...patch };
    const size = mysterySnapshotByteLength(shareableMystery(next));
    if (size > MAX_MYSTERY_SNAPSHOT_BYTES && size >= mysterySnapshotByteLength(shareableMystery(item))) {
      setNotice("This mystery is too large to sync. Shorten its notes or choose a smaller image.");
      return false;
    }
    const nextCaches = latest.caches.map((cache) => cache.id === selected.id ? next : cache);
    latestMysteries.current = { ...latest, caches: nextCaches };
    setCaches(nextCaches);
    return true;
  }

  function resolveSyncConflict(field: MysterySyncField, choice?: string | null) {
    const conflicts = selected?.syncConflicts;
    const conflict = conflicts?.[field];
    if (!conflict) return;
    const remaining = { ...conflicts };
    delete remaining[field];
    const patch: Partial<MysteryCache> = { syncConflicts: Object.keys(remaining).length ? remaining : undefined };
    if (choice !== undefined) {
      if (field === "image") patch.image = choice ?? undefined;
      else patch[field] = choice ?? "";
    }
    updateSelected(patch);
  }

  function openBrowserCapture(code: string) {
    if (Platform.OS === "web") { setNotice("Open the cache in your signed-in browser and use the Geostats helper, or import a GPX."); return; }
    browserCaptureNamespace.current = activeMysteryNamespace.current;
    setBrowserGcCode(code);
  }

  function saveImportedListing(listing: MysteryListing & { gcCode: string; name: string; area: string; country: string; region?: string; publishedLatitude: number; publishedLongitude: number; clues?: string[]; listingComplete?: boolean }): boolean {
    if (!latestMysteries.current.accountLoaded) { setNotice("Wait for your account mysteries to finish loading before importing."); return false; }
    const existing = latestMysteries.current.caches.find((cache) => cache.gcCode.toUpperCase() === listing.gcCode);
    if (existing?.sharedBy) { showMystery(existing.id); setBrowserGcCode(""); return true; }
    const incoming = normalizeMysteryListing(listing);
    const previous = existing ? normalizeMysteryListing(existing) : null;
    const listingTextUpdatedAt = incoming.listingText && incoming.listingText !== previous?.listingText
      ? new Date().toISOString() : existing?.listingTextUpdatedAt;
    const cache: MysteryCache = existing && previous ? {
      ...existing,
      listingText: incoming.listingText || previous.listingText,
      listingTextUpdatedAt,
      clues: [...new Set([...previous.clues, ...incoming.clues])],
      listingImageUrls: [...new Set([...previous.listingImageUrls, ...incoming.listingImageUrls])],
      listingComplete: true
    } : { ...listing, ...incoming, listingTextUpdatedAt, id: newId("mystery"), listingComplete: true, status: "solving", statusUpdatedAt: new Date().toISOString(), notes: "", fieldNotes: "", sharedWith: [], attempts: [] };
    if (mysterySnapshotByteLength(cache) > MAX_MYSTERY_SNAPSHOT_BYTES) { setNotice("This listing is too large to sync. Use a smaller GPX."); return false; }
    if (!existing && !selectMysteryImports(latestMysteries.current.caches, [cache], true).added.length) {
      setNotice(`Your account can hold ${MAX_MYSTERY_WORKSPACES_PER_OWNER} mysteries. Remove one before importing another.`); return false;
    }
    const next = existing ? latestMysteries.current.caches.map((item) => item.id === existing.id ? cache : item) : [cache, ...latestMysteries.current.caches];
    latestMysteries.current = { ...latestMysteries.current, caches: next };
    setCaches(next);
    setBrowserGcCode("");
    setCacheLink("");
    setShowAdd(false);
    showMystery(cache.id);
    setNotice(`${listing.gcCode} imported. Listing text and image links are included for AI sharing.`);
    return true;
  }

  async function importFromText(value: string): Promise<boolean> {
    if (!ready || linkImportInFlight.current) return false;
    const code = mysteryCodeFromText(value);
    if (!code) {
      setNotice("Share a Geocaching cache link, or paste a link or GC code such as GC12345.");
      return true;
    }
    setCacheLink(code);
    const existing = latestMysteries.current.caches.find((cache) => cache.gcCode.toUpperCase() === code);
    if (existing) {
      if (!existing.sharedBy && existing.listingComplete !== true) {
        openBrowserCapture(code);
        setNotice(`${code} is already saved. Capture its listing to add puzzle context while keeping your notes and attempts.`);
      } else {
        showMystery(existing.id);
        setNotice(`${code} is already in your list. Your saved work is unchanged.`);
      }
      return true;
    }
    if (!accountLoaded) {
      setNotice("Loading your mysteries. Try again in a moment.");
      return false;
    }
    linkImportInFlight.current = true;
    setLookingUpCache(true);
    const namespace = activeMysteryNamespace.current;
    try {
      type ListingResponse = { cache: Parameters<typeof saveImportedListing>[0] };
      const lookup = () => apiFetch<ListingResponse>(apiBaseUrl, `/mysteries/lookup/${encodeURIComponent(code)}`, token);
      const response = await lookup();
      if (!mounted.current || activeMysteryNamespace.current !== namespace) return false;
      if (response.cache.listingComplete === true) saveImportedListing(response.cache);
      else openBrowserCapture(code);
      return true;
    } catch (error) {
      if (!mounted.current || activeMysteryNamespace.current !== namespace) return false;
      setCacheLink(code);
      setDetailOpen(false);
      if (error instanceof ApiError && error.code === "MYSTERY_BROWSER_IMPORT_REQUIRED") {
        openBrowserCapture(code);
      } else setNotice(error instanceof Error ? error.message : "Could not load this cache. Try again or import a GPX.");
      return true;
    } finally {
      linkImportInFlight.current = false;
      if (mounted.current) setLookingUpCache(false);
    }
  }

  const importSharedMystery = useEffectEvent(async (share: IncomingMysteryShare) => {
    const handled = await importFromText(share.text);
    if (handled) onIncomingShareHandled(share.id);
    else incomingShareHandled.current = null;
  });
  useEffect(() => {
    if (!incomingShare || !ready || !accountLoaded || linkImportInFlight.current || incomingShareHandled.current === incomingShare.id) return;
    incomingShareHandled.current = incomingShare.id;
    void importSharedMystery(incomingShare);
  }, [incomingShare, ready, accountLoaded, lookingUpCache]);

  async function pasteCacheLink() {
    try {
      const value = await Clipboard.getStringAsync();
      if (!mounted.current) return;
      if (!value.trim()) { setNotice("Copy a cache link from Geocaching first, then tap Paste."); return; }
      setCacheLink(value.trim());
      await importFromText(value);
    } catch {
      setNotice("Could not read the clipboard. Paste a cache link into the box above.");
    }
  }

  async function shareForAi() {
    if (!selected) return;
    try {
      await Share.share({ title: `${selected.gcCode} - ${selected.name}`, message: mysteryAiPrompt(selected, aiCheckerMode) });
    } catch {
      setNotice("Could not open sharing. Use Copy for AI, then paste into your AI app.");
    }
  }

  async function importMysteries() {
    if (!ready || !accountLoaded || mysteryImportInFlight.current) return;
    mysteryImportInFlight.current = true;
    setImportingMysteries(true);
    const namespace = activeMysteryNamespace.current;
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.size ?? 0) > MAX_MYSTERY_GPX_BYTES) throw new Error("Choose a GPX file smaller than 10 MB.");
      const { mysteries, skipped } = parseMysteryGpx(await new File(asset.uri).text());
      if (activeMysteryNamespace.current !== namespace) return;
      let oversized = 0;
      const candidates: MysteryCache[] = [];
      for (const listing of mysteries) {
        const now = new Date().toISOString();
        const cache: MysteryCache = { ...listing, id: newId("mystery"), status: "solving", statusUpdatedAt: now, listingTextUpdatedAt: listing.listingText ? now : undefined, notes: "", fieldNotes: "", clues: listing.clues, sharedWith: [], attempts: [] };
        if (mysterySnapshotByteLength(cache) > MAX_MYSTERY_SNAPSHOT_BYTES || cache.name.length > 300) { oversized++; continue; }
        candidates.push(cache);
      }
      const { added, duplicates, excess } = selectMysteryImports(latestMysteries.current.caches, candidates, latestMysteries.current.accountLoaded);
      const byCode = new Map(candidates.map(cache => [cache.gcCode, cache]));
      let refreshed = 0;
      const updated = latestMysteries.current.caches.map(cache => {
        const listing = byCode.get(cache.gcCode.toUpperCase());
        if (!listing) return cache;
        const merged = refreshMysteryListing(cache, listing, new Date().toISOString());
        if (merged === cache) return cache;
        if (mysterySnapshotByteLength(merged) > MAX_MYSTERY_SNAPSHOT_BYTES || !isSafeMysterySnapshot(merged)) { oversized++; return cache; }
        refreshed++;
        return merged;
      });
      if (added.length || refreshed) {
        const next = [...added, ...updated];
        latestMysteries.current = { ...latestMysteries.current, caches: next };
        setCaches(next);
        setQuery("");
        setFilter("all");
        setShowAdd(false);
      }
      setNotice(`Imported ${added.length} mysteries. Refreshed ${refreshed}.${duplicates > refreshed ? ` ${duplicates - refreshed} already in your list.` : ""}${skipped ? ` Skipped ${skipped} other, duplicate, or invalid waypoints.` : ""}${oversized ? ` ${oversized} listings were too large to sync.` : ""}${excess ? ` Skipped ${excess} caches because your account can hold ${MAX_MYSTERY_WORKSPACES_PER_OWNER} mysteries. Remove some mysteries before importing more.` : ""}${!mysteries.length ? " Choose a GPX containing Mystery or Unknown caches." : ""}`);
    } catch (error) {
      if (activeMysteryNamespace.current === namespace) setNotice(error instanceof Error ? error.message : "Could not import mysteries.");
    } finally {
      mysteryImportInFlight.current = false;
      setImportingMysteries(false);
    }
  }

  async function copyForAi() {
    if (!selected) return;
    try {
      await Clipboard.setStringAsync(mysteryAiPrompt(selected, aiCheckerMode));
      setNotice(
        aiCheckerMode === "ai"
          ? "Copied AI prompt (AI tests in checker). Paste into your AI app and attach any puzzle images separately."
          : "Copied AI prompt (you test in checker). Paste into your AI app and attach any puzzle images separately."
      );
    } catch {
      setNotice("Could not copy. Try again.");
    }
  }

  function addCache() {
    if (!latestMysteries.current.accountLoaded) { setNotice("Wait for your account mysteries to finish loading before adding a cache."); return; }
    const existing = latestMysteries.current.caches.find((cache) => cache.gcCode.toUpperCase() === gcCode.trim().toUpperCase());
    if (existing) { showMystery(existing.id); setNotice("This cache is already in your list. Your saved work is unchanged."); return; }
    if (latestMysteries.current.caches.filter((cache) => !cache.sharedBy).length >= MAX_MYSTERY_WORKSPACES_PER_OWNER) { setNotice(`Your account can hold ${MAX_MYSTERY_WORKSPACES_PER_OWNER} mysteries. Remove one before adding another.`); return; }
    const coordinate = parseCoordinate(published);
    if (!/^GC[A-Z0-9]+$/i.test(gcCode.trim()) || !name.trim() || !coordinate) {
      setNotice("Enter a GC code, name, and valid decimal or geocaching coordinate.");
      return;
    }
    const cache: MysteryCache = {
      id: newId("mystery"),
      gcCode: gcCode.trim().toUpperCase(),
      name: name.trim(),
      area: location.trim(),
      country: country.trim(),
      status: "solving",
      statusUpdatedAt: new Date().toISOString(),
      publishedLatitude: coordinate.latitude,
      publishedLongitude: coordinate.longitude,
      notes: "",
      fieldNotes: "",
      clues: [],
      sharedWith: [],
      attempts: []
    };
    const next = [cache, ...latestMysteries.current.caches];
    latestMysteries.current = { ...latestMysteries.current, caches: next };
    setCaches(next);
    setSelectedId(cache.id);
    setDetailOpen(true);
    requestAnimationFrame(onRequestScrollTop);
    setGcCode(""); setName(""); setLocation(""); setCountry(""); setPublished(""); setShowAdd(false);
    setNotice("Mystery cache added.");
  }

  function addAttempt() {
    if (!selected || selected.sharedBy) return;
    const coordinate = parseCoordinate(attemptText);
    if (!coordinate) {
      setNotice("Use decimal coordinates or N 59° 20.123' E 018° 04.321'.");
      return;
    }
    if (selected.attempts.some((item) => {
      const previous = inputCoordinate(item);
      return item.kind !== "keyword" && item.state === attemptState && previous &&
        Math.abs(previous.latitude - coordinate.latitude) < 0.000001 &&
        Math.abs(previous.longitude - coordinate.longitude) < 0.000001;
    })) {
      setNotice("Those coordinates are already in the attempt history.");
      return;
    }
    const nextStatus = attemptState === "correct" && selected.status !== "archived" ? "solved" : selected.status;
    if (!updateSelected({
      attempts: [{ id: newId("attempt"), kind: "coordinate", ...coordinate, state: attemptState, createdAt: new Date().toISOString() }, ...selected.attempts],
      status: nextStatus,
      ...(nextStatus !== selected.status ? { statusUpdatedAt: new Date().toISOString() } : {})
    })) return;
    setAttemptText("");
    setNotice("Coordinate saved.");
  }

  async function shareWith(user: AppUser) {
    const cache = latestMysteries.current.caches.find(({ id }) => id === selected?.id);
    if (!cache || cache.sharedBy || cache.sharedWith.some((person) => person.id === user.id)) return;
    const namespace = activeMysteryNamespace.current;
    const isCurrent = () => mounted.current && activeMysteryNamespace.current === namespace;
    const mystery = shareableMystery(cache);
    const baseRevision = syncMetadata.current.get(cache.id)?.revision ?? 0;
    try {
      const result = await apiFetch<{ recipient: AppUser; revision: number }>(apiBaseUrl, `/mysteries/${encodeURIComponent(cache.id)}/shares`, token, {
        method: "POST",
        body: JSON.stringify({ recipientId: user.id, mystery, revision: baseRevision + 1, baseRevision })
      });
      if (!isCurrent()) return;
      rememberServerSnapshot(cache, result.revision, stableJsonStringify(mystery));
      setCaches((current) => current.map((item) => item.id === cache.id && !item.sharedWith.some(({ id }) => id === user.id)
        ? { ...item, sharedWith: [...item.sharedWith, result.recipient] }
        : item));
      setShareQuery("");
      setUsers([]);
      setNotice(`Shared with ${result.recipient.username}.`);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof ApiError && error.status === 409) setOwnedLoadAttempt((attempt) => attempt + 1);
      setNotice(error instanceof Error ? error.message : "Could not share this mystery.");
    }
  }

  async function removeShare(user: AppUser) {
    if (!selected || selected.sharedBy) return;
    try {
      await apiFetch(apiBaseUrl, `/mysteries/${encodeURIComponent(selected.id)}/shares/${encodeURIComponent(user.id)}`, token, { method: "DELETE" });
      updateSelected({ sharedWith: selected.sharedWith.filter((person) => person.id !== user.id) });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not stop sharing.");
    }
  }

  async function attachImage() {
    if (!selected || selected.sharedBy) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "image/*", copyToCacheDirectory: true });
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.size ?? 0) > 180_000) {
        setNotice("Choose an image smaller than 180 KB to keep account sync under the 256 KB limit.");
        return;
      }
      const base64 = await new File(asset.uri).base64();
      const candidate = shareableMystery({
        ...selected,
        image: `data:${asset.mimeType ?? "image/jpeg"};base64,${base64}`,
      });
      if (mysterySnapshotByteLength(candidate) > MAX_MYSTERY_SNAPSHOT_BYTES) {
        setNotice("That image makes this mystery too large to sync. Shorten its notes or choose a smaller image.");
        return;
      }
      updateSelected({ image: candidate.image });
      setNotice("Reference image attached.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not attach image.");
    }
  }

  function deleteSelected() {
    if (!selected || selected.sharedBy) return;
    Alert.alert(`Delete ${selected.gcCode}?`, "Solution, field notes, clues, and coordinate attempts will be removed from your account and synced devices.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete", style: "destructive", onPress: async () => {
          try {
            await apiFetch(apiBaseUrl, `/mysteries/${encodeURIComponent(selected.id)}`, token, { method: "DELETE" });
            serverSnapshots.current.delete(selected.id);
            syncMetadata.current.delete(selected.id);
            void writeMysterySyncMetadata(apiBaseUrl, userId, syncMetadata.current);
            const remaining = latestMysteries.current.caches.filter((cache) => cache.id !== selected.id);
            setCaches(remaining);
            setSelectedId(remaining[0]?.id ?? "");
            setDetailOpen(false);
            requestAnimationFrame(onRequestScrollTop);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : "Could not delete this mystery.");
          }
        }
      }
    ]);
  }

  async function exportSolved() {
    try {
      const solved = caches.flatMap((cache) => {
        if (cache.status === "archived") return [];
        const coordinate = finalCoordinate(cache);
        return coordinate ? [{ cache, coordinate }] : [];
      });
      const points = solved.map(({ cache, coordinate }) => `  <wpt lat="${coordinate.latitude}" lon="${coordinate.longitude}"><name>${escapeMarkup(cache.gcCode)}</name><desc>${escapeMarkup(cache.name)}</desc><type>Geocache|Unknown Cache</type></wpt>`).join("\n");
      const file = new File(Paths.cache, "geostats-solved-mysteries.gpx");
      file.write(`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Geostats" xmlns="http://www.topografix.com/GPX/1/1">\n${points}\n</gpx>`);
      await Sharing.shareAsync(file.uri, { dialogTitle: `Share ${solved.length} solved mysteries`, mimeType: "application/gpx+xml", UTI: "com.topografix.gpx" });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not export GPX.");
    }
  }

  return (
    <>
      {!detailOpen || !selected ? <>
      <PageTitle eyebrow="Offline solving workspace" title="Mysteries" />
      <Panel title="Add from Geocaching" subtitle="Enter a GC code, paste a link, or share from Geocaching. New listings open in the built-in browser. Sign in there once if needed.">
        <Field label="Cache link or GC code" value={cacheLink} onChangeText={setCacheLink} autoCapitalize="none" autoCorrect={false} placeholder="https://coord.info/GC12345" />
        <View style={styles.actionRow}>
          <View style={styles.flex}><PrimaryButton label={lookingUpCache ? "Adding cache..." : "Add cache"} disabled={!accountLoaded || lookingUpCache || !cacheLink.trim()} onPress={() => { void importFromText(cacheLink); }} /></View>
          <View style={styles.flex}><SecondaryButton label="Paste" disabled={!accountLoaded || lookingUpCache} onPress={pasteCacheLink} /></View>
        </View>
        {!accountLoaded ? <Text style={styles.muted}>Loading your mysteries before adding a cache...</Text> : null}
        {notice ? <Text accessibilityRole="alert" style={styles.note}>{notice}</Text> : null}
      </Panel>
      <StatGrid rows={[["Caches", caches.length], ["Solved", caches.filter((cache) => cache.status === "solved").length], ["Planned", caches.filter((cache) => cache.status === "planned").length], ["Archived", caches.filter((cache) => cache.status === "archived").length], ["Shared", caches.filter((cache) => cache.sharedBy || cache.sharedWith.length).length]]} />
      <View style={styles.actionRow}>
        <View style={styles.flex}><SecondaryButton label={showAdd ? "Close add form" : "Add manually"} onPress={() => setShowAdd((value) => !value)} /></View>
        <View style={styles.flex}><SecondaryButton label="Export solved GPX" onPress={exportSolved} /></View>
      </View>
      <SecondaryButton label={showImportOptions ? "Hide file import" : "Import a GPX file"} onPress={() => setShowImportOptions((value) => !value)} />
      {showImportOptions ? <Panel title="Import mysteries" subtitle="Download a cache GPX or Pocket Query GPX from Geocaching, then choose it from your phone's Files. Mystery caches, puzzle text, and hints are imported. Existing puzzles receive updated text and additional hints. Notes, solutions, clues and attempts are preserved.">
        <SecondaryButton label={importingMysteries ? "Importing..." : "Choose GPX file"} disabled={!ready || !accountLoaded || importingMysteries} onPress={importMysteries} />
      </Panel> : null}
      {showAdd ? <Panel title="Add a mystery cache">
        {gcCode ? <SecondaryButton label="Open cache on Geocaching" onPress={() => { void Linking.openURL(`https://coord.info/${gcCode}`).catch(() => setNotice("Could not open Geocaching.")); }} /> : null}
        <Field label="GC code" value={gcCode} onChangeText={setGcCode} autoCapitalize="characters" />
        <Field label="Name" value={name} onChangeText={setName} />
        <Field label="Area" value={location} onChangeText={setLocation} />
        <Field label="Country" value={country} onChangeText={setCountry} />
        <Field label="Published coordinate" value={published} onChangeText={setPublished} placeholder="59.34312, 18.07341" />
        <PrimaryButton label="Add cache" onPress={addCache} />
      </Panel> : null}
      <Panel title="Mystery list">
        <Field label="Search" value={query} onChangeText={setQuery} placeholder="Code, name, trip, or area" />
        <Segmented values={["all", "solving", "solved", "planned", "archived"]} active={filter} onPress={(value) => setFilter(value as typeof filter)} />
        {visible.map((cache) => {
          const isSelected = selected?.id === cache.id;
          return <Pressable accessibilityRole="button" accessibilityLabel={`Open ${cache.gcCode} ${cache.name}`} accessibilityState={{ selected: isSelected }} key={`${cache.sharedBy?.id ?? "own"}-${cache.id}`} onPress={() => showMystery(cache.id)} style={[styles.cacheRow, isSelected && styles.selectedRow]}><View style={styles.cacheRowHeading}><Text style={[styles.rowTitle, isSelected && styles.selectedRowTitle]}>{cache.gcCode} · {cache.name}</Text><Text style={styles.cacheRowAction}>Open ›</Text></View><Text style={[styles.muted, isSelected && styles.selectedRowMeta]}>{cache.status}{cache.syncConflicts ? " · Offline edits to review" : ""} · {mysteryLocation(cache) || "No location"}{cache.sharedBy ? ` · from ${cache.sharedBy.username}` : ""}</Text></Pressable>;
        })}
        {!visible.length ? <Text style={styles.muted}>No mysteries match this view.</Text> : null}
      </Panel>
      </> : null}
      {detailOpen && selected ? <>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to mystery list" onPress={showMysteryList} style={styles.mysteryBackButton}><Text style={styles.mysteryBackButtonText}>‹ Mystery list</Text></Pressable>
      <Panel title={`${selected.gcCode} · ${selected.name}`} subtitle={selected.sharedBy ? `Read-only shared workspace from ${selected.sharedBy.username}` : mysteryLocation(selected)}>
        <Segmented values={["solving", "solved", "planned", "archived"]} active={selected.status} disabled={Boolean(selected.sharedBy)} onPress={(value) => {
          const status = value as MysteryStatus;
          updateSelected(status === selected.status ? { status } : { status, statusUpdatedAt: new Date().toISOString() });
        }} />
        <Text style={styles.sectionLabel}>AI checker testing</Text>
        <Segmented
          values={MYSTERY_AI_CHECKER_MODE_OPTIONS.map((option) => option.label)}
          active={MYSTERY_AI_CHECKER_MODE_OPTIONS.find((option) => option.value === aiCheckerMode)?.label ?? MYSTERY_AI_CHECKER_MODE_OPTIONS[0].label}
          onPress={(label) => {
            const match = MYSTERY_AI_CHECKER_MODE_OPTIONS.find((option) => option.label === label);
            if (match) setAiCheckerMode(match.value);
          }}
        />
        <View style={styles.actionRow}>
          <View style={styles.flex}><PrimaryButton label="Share with AI" onPress={shareForAi} /></View>
          <View style={styles.flex}><SecondaryButton label="Copy for AI" onPress={copyForAi} /></View>
        </View>
        <Text style={styles.muted}>Choose your AI app from the share menu, or copy and paste. Includes clues, notes, and attempts. Attach puzzle images separately.</Text>
        <Field label="Trip / route" value={selected.trip ?? ""} editable={!selected.sharedBy} onChangeText={(value) => updateSelected({ trip: value, tripUpdatedAt: new Date().toISOString() })} />
        <Field label="Solution" value={selected.notes} editable={!selected.sharedBy} multiline style={styles.textArea} onChangeText={(value) => updateSelected({ notes: value })} />
        <Field label="Field notes" value={selected.fieldNotes ?? ""} editable={!selected.sharedBy} multiline style={styles.textArea} onChangeText={(value) => updateSelected({ fieldNotes: value })} />
        {selected.syncConflicts && !selected.sharedBy ? <View>
          <Text style={styles.sectionLabel}>Review offline edits</Text>
          {(["notes", "fieldNotes", "image"] as const).map((field) => {
            const conflict = selected.syncConflicts?.[field];
            if (!conflict) return null;
            const label = field === "notes" ? "Solution" : field === "fieldNotes" ? "Field notes" : "Reference image";
            return <View key={field}>
              <Text style={styles.rowTitle}>{label} from this device</Text>
              {[conflict.device, ...(conflict.otherDeviceEdits ?? [])].map((choice, index) => <View key={index}>
                {field === "image" && choice
                  ? <Image source={{ uri: choice }} resizeMode="contain" style={styles.mysteryImage} />
                  : <Text selectable style={styles.muted}>{choice || "Cleared on this device."}</Text>}
                <SecondaryButton label="Use this edit" onPress={() => resolveSyncConflict(field, choice)} />
              </View>)}
              <SecondaryButton label="Keep current edit" onPress={() => resolveSyncConflict(field)} />
            </View>;
          })}
        </View> : null}
        {mysterySnapshotByteLength(shareableMystery(selected)) > MAX_MYSTERY_SNAPSHOT_BYTES
          ? <Text style={styles.error}>This merged Mystery is saved on this device. Shorten its notes or remove an image to sync it.</Text> : null}
        <Text style={styles.sectionLabel}>Listing</Text>
        {selected.listingText || selected.listingImageUrls.length ? <>
          <SecondaryButton label={showListing ? "Hide listing" : "Show listing"} onPress={() => setShowListing((value) => !value)} />
          {showListing ? <>
            {selected.listingText ? <>
              {!selected.sharedBy ? <Text style={styles.muted}>Select and copy listing text, then paste it into Clues to save it.</Text> : null}
              <Text selectable style={styles.rowTitle}>{selected.listingText}</Text>
            </> : null}
            {selected.listingImageUrls.map((url, index) => <SecondaryButton key={url} label={`Open listing image ${index + 1}`} onPress={() => { void Linking.openURL(url).catch(() => setNotice("Could not open this image.")); }} />)}
          </> : null}
        </> : <Text style={styles.muted}>No listing text imported.</Text>}
        <Text style={styles.sectionLabel}>Reference image</Text>
        {selected.image ? <Image source={{ uri: selected.image }} resizeMode="cover" style={styles.mysteryImage} /> : <Text style={styles.muted}>No image attached.</Text>}
        {!selected.sharedBy ? <View style={styles.actionRow}><View style={styles.flex}><SecondaryButton label="Choose image" onPress={attachImage} /></View>{selected.image ? <View style={styles.flex}><SecondaryButton label="Remove image" danger onPress={() => updateSelected({ image: undefined })} /></View> : null}</View> : null}
        <Text style={styles.sectionLabel}>Clues</Text>
        {selected.clues.map((item) => <Pressable disabled={Boolean(selected.sharedBy)} key={item} onPress={() => updateSelected({ clues: selected.clues.filter((value) => value !== item) })}><Text style={styles.chip}>× {item}</Text></Pressable>)}
        {!selected.sharedBy ? <View style={styles.inlineForm}><TextInput style={[styles.input, styles.flex]} value={clue} onChangeText={setClue} multiline accessibilityLabel="Clue text" placeholder="Add a clue" placeholderTextColor="#668074" /><Pressable style={styles.smallButton} onPress={() => { if (clue.trim() && updateSelected({ clues: [...new Set([...selected.clues, clue.trim()])] })) setClue(""); }}><Text style={styles.smallButtonText}>Add</Text></Pressable></View> : null}
        <Text style={styles.sectionLabel}>Coordinate attempts</Text>
        {!selected.sharedBy ? <>
          <Field label="Coordinate" value={attemptText} onChangeText={setAttemptText} placeholder="N 59° 20.123' E 018° 04.321'" />
          <Segmented values={["unchecked", "wrong", "correct"]} active={attemptState} onPress={(value) => setAttemptState(value as CheckState)} />
          <PrimaryButton label="Save coordinate" onPress={addAttempt} />
        </> : null}
        {selected.attempts.map((attempt) => {
          const revealed = revealedCoordinate(attempt);
          const isCorrect = attempt.state === "correct";
          const isWrong = attempt.state === "wrong";
          const statusLabel = isCorrect ? "✓ Correct" : isWrong ? "× Wrong" : attempt.state === "planned" ? "Planned" : "Not checked";
          return <View key={attempt.id} style={[styles.attemptRow, isCorrect && styles.attemptRowCorrect, isWrong && styles.attemptRowWrong]}><View style={styles.flex}><View style={styles.attemptHeading}><Text style={[styles.attemptCoordinate, isCorrect && styles.attemptCoordinateCorrect, isWrong && styles.attemptCoordinateWrong]}>{attemptLabel(attempt)}</Text><Text style={[styles.attemptStatus, isCorrect && styles.attemptStatusCorrect, isWrong && styles.attemptStatusWrong]}>{statusLabel}</Text></View>{revealed ? <Text style={styles.correctCoordinate}>Correct coordinates: {revealed.latitude.toFixed(5)}, {revealed.longitude.toFixed(5)}</Text> : null}<Text style={styles.attemptMeta}>{attempt.kind === "keyword" ? "Keyword" : attempt.kind === "approach" ? "Approach" : "Coordinate"} · {dateText(attempt.createdAt)}</Text></View>{!selected.sharedBy ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${attemptLabel(attempt)}`} onPress={() => updateSelected({ attempts: selected.attempts.filter((item) => item.id !== attempt.id) })}><Text style={styles.danger}>Remove</Text></Pressable> : null}</View>;
        })}
        {!selected.sharedBy ? <>
          <Text style={styles.sectionLabel}>Share with a Geostats user</Text>
          {selected.sharedWith.map((person) => <View key={person.id} style={styles.attemptRow}><Text style={styles.rowTitle}>{person.username}</Text><Pressable onPress={() => removeShare(person)}><Text style={styles.danger}>Remove</Text></Pressable></View>)}
          <Field label="Find user" value={shareQuery} onChangeText={setShareQuery} autoCapitalize="none" />
          {users.filter((user) => !selected.sharedWith.some((person) => person.id === user.id)).map((user) => <Pressable key={user.id} onPress={() => shareWith(user)} style={styles.cacheRow}><Text style={styles.linkText}>Share with {user.username}</Text></Pressable>)}
          <SecondaryButton label="Delete mystery" danger onPress={deleteSelected} />
        </> : null}
      </Panel>
      </> : null}
      {detailOpen && notice ? <Text accessibilityRole="alert" style={styles.note}>{notice}</Text> : null}
      {browserGcCode && Platform.OS !== "web" ? <MysteryBrowser key={`${apiBaseUrl}:${userId}:${browserGcCode}`} gcCode={browserGcCode} onClose={() => setBrowserGcCode("")} onImport={(listing) => { if (browserCaptureNamespace.current === activeMysteryNamespace.current) return saveImportedListing(listing); setBrowserGcCode(""); return false; }} /> : null}
      <LoadState loading={!ready} error={null} />
    </>
  );
}

function travelPlanFiles(apiBaseUrl: string, userId: string) {
  const key = mysteryStorageNamespace(apiBaseUrl, userId);
  return {
    active: new File(Paths.document, `geostats-trips-${key}.json`),
    backup: new File(Paths.document, `geostats-trips-${key}.backup.json`),
    pending: new File(Paths.document, `geostats-trips-${key}.tmp`)
  };
}

function validAccountPlan(value: unknown): value is AccountTravelPlan {
  return Boolean(normalizeAccountTravelPlan(value));
}

function TravelScreen({ apiBaseUrl, token, userId }: { apiBaseUrl: string; token: string; userId: string }) {
  const [caches, setCaches] = useState<MysteryCache[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "ready" | "unsolved">("all");
  const [searchMode, setSearchMode] = useState<"nearby" | "route">("nearby");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [radiusKm, setRadiusKm] = useState("10");
  const [includeFound, setIncludeFound] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<TravelSearchResult | null>(null);
  const [selectedRecommendations, setSelectedRecommendations] = useState<Set<string>>(new Set());
  const [plans, setPlans] = useState<AccountTravelPlan[]>([]);
  const [plansReady, setPlansReady] = useState(false);
  const [planStatus, setPlanStatus] = useState("");
  const [savingPlan, setSavingPlan] = useState(false);
  const [planName, setPlanName] = useState("");
  const [openPlan, setOpenPlan] = useState<string | null>(null);
  const [reloadPlans, setReloadPlans] = useState(0);
  const planRequestEpoch = useRef(0);
  const planSaveController = useRef<AbortController | null>(null);
  const refreshAfterPlanSave = useRef(false);
  const plansRef = useRef<AccountTravelPlan[]>([]);
  const files = useMemo(() => travelPlanFiles(apiBaseUrl, userId), [apiBaseUrl, userId]);

  function rememberPlans(next: AccountTravelPlan[], persist: boolean) {
    plansRef.current = next;
    setPlans(next);
    if (persist) {
      try {
        replaceJsonFile(files.active, files.pending, files.backup, JSON.stringify(next), validAccountPlan);
      } catch {
        setPlanStatus("Trips are synced. This device could not save an offline copy.");
      }
    }
  }

  useEffect(() => {
    if (planSaveController.current) {
      refreshAfterPlanSave.current = true;
      return;
    }
    const epoch = ++planRequestEpoch.current;
    const current = () => planRequestEpoch.current === epoch;
    void (async () => {
      if (!plansRef.current.length && (files.active.exists || files.backup.exists)) {
        const cached = await readJsonArrayWithRecovery(
          files.active, files.backup, () => new File(Paths.cache, `geostats-trips-corrupt-${Date.now()}.json`),
          validAccountPlan, (message, error) => console.warn(message, error)
        );
        if (!current()) return;
        rememberPlans(cached, false);
      }
      try {
        const { plans: remote } = await apiFetchWithTimeout<{ plans: unknown[] }>(apiBaseUrl, "/travel-plans", token);
        if (!current()) return;
        const next = remote.flatMap((value) => {
          const plan = normalizeAccountTravelPlan(value);
          return plan ? [plan] : [];
        });
        setPlanStatus("");
        rememberPlans(next, true);
      } catch (cause) {
        if (!current()) return;
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
          rememberPlans([], false);
          setPlanStatus("Sign in again to open account trips.");
        } else {
          setPlanStatus(plansRef.current.length ? "Showing trips saved on this device." : "Connect to load your saved trips.");
        }
      } finally {
        if (current()) setPlansReady(true);
      }
    })();
    return () => { planRequestEpoch.current += 1; };
  }, [apiBaseUrl, files, reloadPlans, token]);

  useEffect(() => () => {
    planSaveController.current?.abort();
    planSaveController.current = null;
  }, [apiBaseUrl, token]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setReloadPlans((value) => value + 1);
    });
    return () => subscription.remove();
  }, []);

  const pool = useApi<TravelPoolSummary>(apiBaseUrl, token, "/map/travel-pool", { total: 0, found: 0, unfound: 0, poolTruncated: false, types: [] });
  useEffect(() => {
    let active = true;
    setCaches([]);
    void readMysteries(apiBaseUrl, userId).then((stored) => {
      if (active) setCaches(stored);
    });
    return () => { active = false; };
  }, [apiBaseUrl, userId]);
  const visible = caches.filter((cache) => {
    if (cache.status === "archived") return false;
    const isReady = Boolean(finalCoordinate(cache));
    const matchesFilter = filter === "all" || (filter === "ready" ? isReady : !isReady);
    const normalized = query.trim().toLowerCase();
    return matchesFilter && (!normalized || `${cache.gcCode} ${cache.name} ${cache.trip ?? ""} ${mysteryLocation(cache)}`.toLowerCase().includes(normalized));
  });
  const groups = visible.reduce<Record<string, MysteryCache[]>>((result, cache) => {
    const key = cache.trip?.trim() || cache.area.trim() || cache.county?.trim() || "Unassigned";
    (result[key] ??= []).push(cache);
    return result;
  }, {});
  const readyCount = caches.filter((cache) => cache.status !== "archived" && finalCoordinate(cache)).length;
  const tripCount = new Set(caches.filter((cache) => cache.status !== "archived").map((cache) => cache.trip?.trim()).filter(Boolean)).size;

  function changeSearchMode(value: string) {
    const mode = value as typeof searchMode;
    setSearchMode(mode);
    setRadiusKm(mode === "nearby" ? "10" : "2");
    setSearchResult(null);
    setSearchError(null);
  }

  async function findCaches() {
    const cleanOrigin = origin.trim();
    const cleanDestination = destination.trim();
    const radius = Number(radiusKm);
    if (cleanOrigin.length < 2) {
      setSearchError(searchMode === "nearby" ? "Enter a town, address, or landmark." : "Enter a starting point.");
      return;
    }
    if (searchMode === "route" && cleanDestination.length < 2) {
      setSearchError("Enter a destination.");
      return;
    }
    if (!Number.isFinite(radius) || radius < 0.5 || radius > 100) {
      setSearchError("Radius must be between 0.5 and 100 km.");
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const mysteryCaches = caches.flatMap((cache) => {
        if (cache.status === "archived") return [];
        const coordinate = finalCoordinate(cache);
        return coordinate ? [{
          id: cache.id,
          gcCode: cache.gcCode,
          name: cache.name,
          latitude: coordinate.latitude,
          longitude: coordinate.longitude,
          country: cache.country,
          region: cache.region,
          county: cache.county
        }] : [];
      });
      const result = await apiFetch<TravelSearchResult>(apiBaseUrl, "/map/travel-search", token, {
        method: "POST",
        body: JSON.stringify({
          mode: searchMode,
          origin: cleanOrigin,
          destination: searchMode === "route" ? cleanDestination : undefined,
          radiusKm: radius,
          includeFound,
          mysteryCaches
        })
      });
      setSearchResult(result);
      setSelectedRecommendations(new Set(result.recommendations
        .filter((cache) => !cache.found)
        .slice(0, MAX_GOOGLE_MAPS_ROUTE_CACHES)
        .map((cache) => cache.id)));
    } catch (error) {
      setSearchResult(null);
      setSelectedRecommendations(new Set());
      setSearchError(error instanceof Error ? error.message : "The cache search failed. Try again.");
    } finally {
      setSearching(false);
    }
  }

  function toggleRecommendation(cacheId: string) {
    setSelectedRecommendations((current) => {
      const next = new Set(current);
      if (next.has(cacheId)) {
        next.delete(cacheId);
        setSearchError(null);
      } else if (next.size >= MAX_GOOGLE_MAPS_ROUTE_CACHES) {
        setSearchError(`Google Maps accepts up to ${MAX_GOOGLE_MAPS_ROUTE_CACHES} caches in one route.`);
      } else {
        next.add(cacheId);
        setSearchError(null);
      }
      return next;
    });
  }

  function selectedStops() {
    return searchResult?.recommendations.filter((cache) => selectedRecommendations.has(cache.id)) ?? [];
  }

  function openRecommendedRoute() {
    if (!searchResult) return;
    const url = travelPlanDirectionsUrl({ ...searchResult, caches: selectedStops() });
    if (!url) {
      setSearchError("Choose at least one cache for directions.");
      return;
    }
    void Linking.openURL(url).catch(() => setSearchError("Could not open Maps."));
  }

  async function savePlan(plan: TravelPlan, version: number) {
    if (planSaveController.current || !plansReady) return;
    const controller = new AbortController();
    planSaveController.current = controller;
    planRequestEpoch.current += 1;
    setSavingPlan(true);
    setPlanStatus("");
    try {
      const { plan: saved } = await apiFetch<{ plan: AccountTravelPlan }>(apiBaseUrl, `/travel-plans/${plan.id}`, token, {
        method: "PUT", body: JSON.stringify({ plan, version }), signal: controller.signal
      });
      if (controller.signal.aborted) return;
      setPlansReady(true);
      setPlanName("");
      setOpenPlan(saved.id);
      rememberPlans([saved, ...plansRef.current.filter(({ id }) => id !== saved.id)], true);
    } catch (cause) {
      if (!controller.signal.aborted) setPlanStatus(cause instanceof Error ? cause.message : "Could not save this trip.");
    } finally {
      if (planSaveController.current === controller) {
        planSaveController.current = null;
        setSavingPlan(false);
        if (refreshAfterPlanSave.current) {
          refreshAfterPlanSave.current = false;
          setReloadPlans((value) => value + 1);
        }
      }
    }
  }

  function saveRecommendations() {
    const plan = normalizeTravelPlan(searchResult && {
      ...searchResult, id: newId("trip"), name: planName, createdAt: new Date().toISOString(),
      radiusKm: searchResult.radiusKm ?? Number(radiusKm), caches: selectedStops()
    });
    if (!plan) {
      setSearchError("Enter a trip name and choose at least one recommended cache.");
      return;
    }
    setSearchError(null);
    void savePlan(plan, 0);
  }

  async function shareTripGpx(plan: TravelPlan) {
    try {
      const file = new File(Paths.cache, `geostats-trip-${plan.id}.gpx`);
      file.write(travelPlanGpx(plan));
      await Sharing.shareAsync(file.uri, { dialogTitle: `Share ${plan.name}`, mimeType: "application/gpx+xml", UTI: "com.topografix.gpx" });
    } catch {
      setPlanStatus("Could not export this trip.");
    }
  }

  return (
    <>
      <PageTitle eyebrow="Find caches for the journey" title="Travel" />
      <Text style={styles.muted}>Search around a place or find caches along the drive. Your solved mysteries join the imported cache pool.</Text>
      <StatGrid rows={[["Trips", tripCount], ["Ready to find", readyCount], ["Still solving", Math.max(0, caches.length - readyCount)], ["Total caches", caches.length]]} />
      <Panel title="Saved trips">
        {planStatus ? <Text accessibilityRole="alert" style={styles.note}>{planStatus}</Text> : null}
        {plansReady && !plans.length && !planStatus ? <Text style={styles.muted}>Save a trip here or on the web to open it on this device.</Text> : null}
        {!plansReady && !plans.length ? <Text style={styles.muted}>Loading account trips…</Text> : null}
        <SecondaryButton label="Refresh saved trips" disabled={savingPlan} onPress={() => setReloadPlans((value) => value + 1)} />
        {plans.map((plan) => <View key={plan.id}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: openPlan === plan.id }} style={styles.cacheRow} onPress={() => setOpenPlan((current) => current === plan.id ? null : plan.id)}>
            <Text style={styles.rowTitle}>{plan.name} · {plan.caches.length} stops</Text>
            <Text style={styles.muted}>{plan.origin.label}{plan.destination ? ` to ${plan.destination.label}` : ""}</Text>
          </Pressable>
          {openPlan === plan.id ? <>
            {plan.caches.map((cache, index) => <View key={cache.id} style={styles.attemptRow}>
              <View style={styles.flex}><Text style={styles.rowTitle}>{index + 1}. {cache.gcCode} · {cache.name}</Text>
                <Text selectable style={styles.muted}>{cache.latitude.toFixed(5)}, {cache.longitude.toFixed(5)}</Text></View>
              <SecondaryButton label="↑" accessibilityLabel={`Move ${cache.name} earlier`} disabled={savingPlan || index === 0} onPress={() => void savePlan({ ...plan, caches: moveTravelStop(plan.caches, index, -1) }, plan.version)} />
              <SecondaryButton label="↓" accessibilityLabel={`Move ${cache.name} later`} disabled={savingPlan || index === plan.caches.length - 1} onPress={() => void savePlan({ ...plan, caches: moveTravelStop(plan.caches, index, 1) }, plan.version)} />
            </View>)}
            {plan.caches.length > MAX_TRAVEL_DIRECTIONS_STOPS + (plan.mode === "nearby" ? 1 : 0)
              ? <Text style={styles.muted}>Google Maps uses up to eight intermediate stops. The GPX includes every stop.</Text> : null}
            <View style={styles.actionRow}>
              <View style={styles.flex}><SecondaryButton label="Open Maps" onPress={() => void Linking.openURL(travelPlanDirectionsUrl(plan)).catch(() => setPlanStatus("Could not open Maps."))} /></View>
              <View style={styles.flex}><SecondaryButton label="Export GPX" onPress={() => void shareTripGpx(plan)} /></View>
            </View>
          </> : null}
        </View>)}
      </Panel>
      <Panel title="Find caches" subtitle={pool.loading ? "Checking your cache pool..." : `${pool.data.unfound}${pool.data.poolTruncated ? "+" : ""} unfound of ${pool.data.total}${pool.data.poolTruncated ? "+" : ""} imported caches`}>
        <Segmented values={["nearby", "route"]} active={searchMode} onPress={changeSearchMode} disabled={searching} />
        <Field label={searchMode === "nearby" ? "Where are you?" : "Start"} value={origin} onChangeText={setOrigin} placeholder={searchMode === "nearby" ? "Town, address, or landmark" : "Starting town or address"} />
        {searchMode === "route" ? <Field label="Destination" value={destination} onChangeText={setDestination} placeholder="Destination town or address" /> : null}
        <Field label={searchMode === "nearby" ? "Search radius in km" : "Distance from route in km"} value={radiusKm} onChangeText={setRadiusKm} keyboardType="decimal-pad" />
        <Segmented values={["unfound", "include found"]} active={includeFound ? "include found" : "unfound"} onPress={(value) => setIncludeFound(value === "include found")} disabled={searching} />
        <PrimaryButton label={searching ? "Searching..." : "Find caches"} onPress={() => { if (!searching) void findCaches(); }} />
        {searchError ? <Text style={styles.error}>{searchError}</Text> : null}
        {searchResult ? <View style={styles.travelResults}>
          <View style={styles.travelResultHeading}>
            <View style={styles.flex}><Text style={styles.panelTitle}>{searchResult.recommendations.length} recommendations</Text><Text style={styles.muted}>{searchResult.origin.label}{searchResult.destination ? ` to ${searchResult.destination.label}` : ""}</Text></View>
            <Text style={styles.travelResultCount}>{selectedRecommendations.size}/{MAX_GOOGLE_MAPS_ROUTE_CACHES} picked</Text>
          </View>
          {searchResult.route ? <Text style={styles.note}>{Math.round(searchResult.route.distanceMeters / 1000)} km, about {Math.max(1, Math.round(searchResult.route.durationSeconds / 60))} min</Text> : null}
          {searchResult.recommendations.map((cache) => {
            const selected = selectedRecommendations.has(cache.id);
            return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} key={cache.id} onPress={() => toggleRecommendation(cache.id)} style={[styles.travelRecommendation, selected && styles.travelRecommendationSelected]}>
              <View style={[styles.travelCheck, selected && styles.travelCheckSelected]}><Text style={styles.travelCheckText}>{selected ? "✓" : ""}</Text></View>
              <View style={styles.flex}><Text style={styles.rowTitle}>{cache.gcCode} · {cache.name}</Text><Text style={styles.muted}>{cache.distanceKm.toFixed(1)} km · {cache.cacheType ?? "Unknown type"}{cache.found ? " · found" : ""}</Text></View>
            </Pressable>;
          })}
          {!searchResult.recommendations.length ? <Text style={styles.muted}>No matching caches found. Try a wider radius or import a Pocket Query for this area.</Text> : null}
          {searchResult.resultsTruncated ? <Text style={styles.muted}>Showing the first {searchResult.resultLimit} matching caches.</Text> : null}
          {searchResult.recommendations.length ? <>
            <Field label="Trip name" value={planName} onChangeText={setPlanName} maxLength={80} />
            <PrimaryButton label={savingPlan ? "Saving…" : "Save picked caches"} disabled={savingPlan || !plansReady} onPress={saveRecommendations} />
            <SecondaryButton label="Open picked caches in Maps" onPress={openRecommendedRoute} />
          </> : null}
        </View> : null}
        <LoadState loading={pool.loading} error={pool.error} />
      </Panel>
      <Panel title="Travel plan">
        <Field label="Search" value={query} onChangeText={setQuery} placeholder="Trip, area, or cache" />
        <Segmented values={["all", "ready", "unsolved"]} active={filter} onPress={(value) => setFilter(value as typeof filter)} />
        {Object.entries(groups).map(([group, groupCaches]) => <View key={group} style={styles.routeGroup}><Text style={styles.panelTitle}>{group}</Text><Text style={styles.muted}>{groupCaches.filter(finalCoordinate).length}/{groupCaches.length} ready</Text>{groupCaches.map((cache) => {
          const coordinate = finalCoordinate(cache);
          return <Pressable key={cache.id} onPress={() => coordinate ? Linking.openURL(`https://maps.google.com/?q=${coordinate.latitude},${coordinate.longitude}`) : Linking.openURL(`https://coord.info/${cache.gcCode}`)} style={styles.cacheRow}><Text style={styles.rowTitle}>{coordinate ? "✓" : "○"} {cache.gcCode} · {cache.name}</Text><Text style={styles.muted}>{coordinate ? `${coordinate.latitude.toFixed(5)}, ${coordinate.longitude.toFixed(5)} · tap for directions` : "Needs solution"} · {mysteryLocation(cache) || "No location"}</Text></Pressable>;
        })}</View>)}
        {!Object.keys(groups).length ? <Text style={styles.muted}>No caches for this view.</Text> : null}
      </Panel>
    </>
  );
}

function PageTitle({ eyebrow, title }: { eyebrow: string; title: string }) {
  return <View style={styles.pageTitle}><Text style={styles.eyebrow}>{eyebrow}</Text><Text style={styles.title}>{title}</Text></View>;
}

function FeatureCard({ screen, onPress }: { screen: ScreenId; onPress: () => void }) {
  const detail = screenDetails[screen];
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.featureCard, pressed && styles.pressed]}>
      <View style={styles.featureCardTop}>
        <View style={styles.featureIcon}><Text style={styles.featureIconText}>{detail.icon}</Text></View>
        <Text style={styles.featureArrow}>↗</Text>
      </View>
      <Text style={styles.featureTitle}>{detail.label}</Text>
      <Text style={styles.featureSubtitle} numberOfLines={2}>{detail.eyebrow}</Text>
    </Pressable>
  );
}

function QuickAction({ screen, onPress }: { screen: ScreenId; onPress: () => void }) {
  const detail = screenDetails[screen];
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.quickAction, pressed && styles.pressed]}>
      <Text style={styles.quickActionIcon}>{detail.icon}</Text>
      <Text style={styles.quickActionLabel}>{detail.label}</Text>
    </Pressable>
  );
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { label, style, ...rest } = props;
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput placeholderTextColor="#76827c" style={[styles.input, rest.multiline && styles.textArea, style]} {...rest} /></View>;
}

function PrimaryButton({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.primaryButton, disabled && { opacity: 0.5 }]}><Text style={styles.primaryButtonText}>{label}</Text></Pressable>;
}

function SecondaryButton({ label, onPress, danger = false, disabled = false, accessibilityLabel }: { label: string; onPress: () => void; danger?: boolean; disabled?: boolean; accessibilityLabel?: string }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.secondaryButton, danger && styles.secondaryButtonDanger, disabled && { opacity: 0.5 }]}><Text style={[styles.secondaryButtonText, danger && styles.danger]}>{label}</Text></Pressable>;
}

function Segmented({ values, active, onPress, disabled = false }: { values: readonly string[]; active: string; onPress: (value: string) => void; disabled?: boolean }) {
  return <View style={styles.segmented}>{values.map((value) => {
    const isActive = active === value;
    return <Pressable accessibilityRole="button" accessibilityState={{ selected: isActive, disabled }} disabled={disabled} key={value} onPress={() => onPress(value)} style={[styles.segmentButton, isActive && styles.segmentButtonActive, isActive && value === "correct" && styles.segmentButtonCorrect, isActive && value === "wrong" && styles.segmentButtonWrong]}><Text style={[styles.segmentText, isActive && styles.segmentTextActive, isActive && (value === "correct" || value === "wrong") && styles.segmentTextStatusActive]}>{value}</Text></Pressable>;
  })}</View>;
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return <View style={styles.panel}><View style={styles.panelHeading}><Text style={styles.panelTitle}>{title}</Text>{subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}</View>{children}</View>;
}

function StatGrid({ rows }: { rows: Array<[string, unknown]> }) {
  return <View style={styles.statGrid}>{rows.map(([label, value]) => <View key={label} style={styles.statCard}><Text style={styles.statValue}>{text(value)}</Text><Text style={styles.muted}>{label}</Text></View>)}</View>;
}

function Bars({ data, nameKey = "key" }: { data: any[]; nameKey?: "key" | "name" }) {
  const visible = data;
  const max = Math.max(1, ...visible.map((row) => Number(row.count ?? row.average ?? 0)));
  if (visible.length === 0) return <Text style={styles.muted}>No data yet.</Text>;
  return <View style={styles.bars}>{visible.map((row) => { const value = Number(row.count ?? row.average ?? 0); return <View key={`${row[nameKey] ?? row.year}-${value}`} style={styles.barRow}><Text style={styles.barLabel} numberOfLines={1}>{row[nameKey] ?? row.year}</Text><View style={styles.barTrack}><View style={[styles.barFill, { width: `${Math.max(3, (value / max) * 100)}%` }]} /></View><Text style={styles.barValue}>{text(value)}</Text></View>; })}</View>;
}

function KeyValue({ rows }: { rows: Array<[string, unknown]> }) {
  return <View>{rows.map(([key, value]) => <View key={key} style={styles.keyValue}><Text style={styles.muted}>{key}</Text><Text style={styles.keyValueText}>{text(value, "-")}</Text></View>)}</View>;
}

function Rows({ rows }: { rows: Array<Array<unknown>> }) {
  if (rows.length === 0) return <Text style={styles.muted}>No rows yet.</Text>;
  return <View>{rows.map((row, index) => <View key={index} style={styles.rowLine}>{row.map((cell, cellIndex) => <Text key={cellIndex} style={cellIndex === 0 ? styles.rowTitle : styles.muted} numberOfLines={2}>{text(cell, "-")}</Text>)}</View>)}</View>;
}

function BreakdownPanel({ title, groups }: { title: string; groups: Array<[string, any[]]> }) {
  return <Panel title={title} subtitle="Tap a category to expand it">{groups.map(([label, data]) => <BreakdownGroup key={label} label={label} data={data} />)}</Panel>;
}

function BreakdownGroup({ label, data }: { label: string; data: any[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={styles.breakdownGroup}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded((current) => !current)} style={styles.breakdownToggle}>
        <View style={styles.flex}><Text style={styles.sectionLabel}>{label}</Text><Text style={styles.muted}>{data.length} categories</Text></View>
        <Text style={styles.breakdownChevron}>{expanded ? "−" : "+"}</Text>
      </Pressable>
      {expanded ? <View style={styles.breakdownContent}><Bars data={data} /></View> : null}
    </View>
  );
}

function ExtremeCachesPanel({ apiBaseUrl, token }: { apiBaseUrl: string; token: string }) {
  const [country, setCountry] = useState("");
  const path = country ? `/stats/extreme-caches?country=${encodeURIComponent(country)}` : "/stats/extreme-caches";
  const { data, loading, error } = useApi<ExtremeCachesData>(apiBaseUrl, token, path, { countries: [], selectedCountry: null, selectedRegion: null, referenceRegions: [], homeCountry: null, reference: null });
  const selectingHomeCountry = !country && Boolean(data.homeCountry) && data.countries.includes(data.homeCountry!);
  useEffect(() => {
    if (selectingHomeCountry) setCountry(data.homeCountry!);
  }, [data.homeCountry, selectingHomeCountry]);
  const labels: Array<[keyof NonNullable<ExtremeCachesData["reference"]>["extremes"], string, string]> = [
    ["northernmost", "Northernmost", "N"],
    ["southernmost", "Southernmost", "S"],
    ["easternmost", "Easternmost", "E"],
    ["westernmost", "Westernmost", "W"],
    ["highest", "Highest", "↑"],
    ["lowest", "Lowest", "↓"]
  ];
  const reference = data.reference;
  return (
    <Panel title="Extreme caches" subtitle={reference ? `Project-GC reference points for ${reference.region ?? reference.country}` : "Project-GC reference points for your home country"}>
      {reference ? <View style={styles.extremeGrid}>{labels.map(([key, label, mark]) => {
        const entry = reference.extremes[key];
        return <Pressable key={key} onPress={() => void Linking.openURL(`https://coord.info/${entry.gcCode}`)} style={[styles.extremeCard, entry.found && styles.extremeCardFound]}>
          <View style={[styles.extremeMark, entry.found && styles.extremeMarkFound]}><Text style={styles.extremeMarkText}>{entry.found ? "✓" : mark}</Text></View>
          <View style={styles.flex}><Text style={styles.extremeLabel}>{label}</Text><Text style={styles.rowTitle} numberOfLines={2}>{entry.gcCode} · {entry.name}</Text>{entry.elevationMeters != null ? <Text style={styles.muted}>{Math.round(entry.elevationMeters)} m</Text> : null}</View>
        </Pressable>;
      })}</View> : !loading && !selectingHomeCountry ? <Text style={styles.muted}>Import finds from a supported country to see its reference extremes.</Text> : null}
      <LoadState loading={loading || selectingHomeCountry} error={error} />
    </Panel>
  );
}

function DifficultyGrid({ data }: { data: Array<{ difficulty: number; terrain: number; count: number }> }) {
  const byKey = new Map(data.map((cell) => [`${cell.difficulty}/${cell.terrain}`, cell.count]));
  const ratings = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
  const max = Math.max(1, ...data.map((cell) => cell.count));
  return (
    <View style={styles.dtChart}>
      <Text style={styles.dtAxisTitle}>Difficulty ↑</Text>
      <View style={styles.dtMatrix}>
        <View style={styles.dtRow}>
          <View style={styles.dtRowLabel} />
          {ratings.map((terrain) => <Text key={terrain} style={styles.dtColumnLabel}>{terrain}</Text>)}
        </View>
        {[...ratings].reverse().map((difficulty) => (
          <View key={difficulty} style={styles.dtRow}>
            <Text style={styles.dtRowLabel}>{difficulty}</Text>
            {ratings.map((terrain) => {
              const count = byKey.get(`${difficulty}/${terrain}`) ?? 0;
              const intensity = count / max;
              return (
                <View
                  key={`${difficulty}-${terrain}`}
                  accessible
                  accessibilityLabel={`Difficulty ${difficulty}, terrain ${terrain}: ${count} finds`}
                  style={[styles.dtCell, { backgroundColor: count ? mixColor("#3b5136", "#ffc052", intensity) : "#20382c" }]}
                >
                  <Text style={[styles.dtText, intensity > 0.55 && styles.dtTextStrong]}>{count || ""}</Text>
                </View>
              );
            })}
          </View>
        ))}
        <Text style={styles.dtTerrainTitle}>Terrain →</Text>
      </View>
    </View>
  );
}

function CalendarHeatmap({ data }: { data: CountBucket[] }) {
  const counts = new Map(data.map((bucket) => [bucket.key, bucket.count]));
  const max = Math.max(1, ...data.map((bucket) => bucket.count));
  const filled = data.filter((bucket) => bucket.count > 0).length;
  return (
    <View style={styles.calendarWrap}>
      <View style={styles.calendarGrid}>
        {monthLabels.map((month, monthIndex) => (
          <View key={month} style={styles.calendarMonth}>
            <Text style={styles.calendarMonthLabel}>{month}</Text>
            <View style={styles.calendarDays}>
              {Array.from({ length: 31 }, (_, dayIndex) => {
                const key = `${String(monthIndex + 1).padStart(2, "0")}-${String(dayIndex + 1).padStart(2, "0")}`;
                const count = counts.get(key) ?? 0;
                return <View key={key} style={[styles.calendarCell, count > 0 && styles.calendarCellFilled, { opacity: count > 0 ? 0.35 + (count / max) * 0.65 : 0.2 }]} />;
              })}
            </View>
          </View>
        ))}
      </View>
      <Text style={styles.muted}>Filled dates: {filled}/366 ({((filled / 366) * 100).toFixed(1)}%)</Text>
    </View>
  );
}

function MonthMatrix({ data }: { data: CountBucket[] }) {
  const counts = new Map(data.map((bucket) => [bucket.key, bucket.count]));
  const years = [...new Set(data.map((bucket) => bucket.key.slice(0, 4)))].sort();
  const max = Math.max(1, ...data.map((bucket) => bucket.count));
  if (years.length === 0) return <Text style={styles.muted}>No data yet.</Text>;
  return (
    <View style={styles.monthMatrix}>
      {years.map((year) => (
        <View key={year} style={styles.monthMatrixRow}>
          <Text style={styles.monthMatrixYear}>{year}</Text>
          <View style={styles.monthMatrixCells}>
            {monthLabels.map((_, index) => {
              const key = `${year}-${String(index + 1).padStart(2, "0")}`;
              const count = counts.get(key) ?? 0;
              return <View key={key} style={[styles.monthMatrixCell, count > 0 && styles.calendarCellFilled, { opacity: count > 0 ? 0.35 + (count / max) * 0.65 : 0.2 }]} />;
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

function NativeMap({ points }: { points: CachePoint[] }) {
  const visible = selectNativeMapPoints(validMapPoints(points), MAX_NATIVE_MAP_MARKERS);
  if (visible.length === 0) return <Text style={styles.muted}>No coordinates yet.</Text>;
  if (!NATIVE_MAP_AVAILABLE) {
    return <View style={styles.mapUnavailable}><Text style={styles.mapUnavailableTitle}>Map preview unavailable</Text><Text style={styles.muted}>This Android build does not have a Google Maps key. Your cache locations remain available below.</Text></View>;
  }
  return (
    <View style={styles.nativeMapFrame}>
      <MapView style={styles.nativeMap} initialRegion={regionForPoints(visible)} provider={ANDROID_MAP_PROVIDER} showsCompass showsScale>
        {visible.map((point) => (
          <Marker
            key={`${point.isOwnHide ? "hide" : "find"}-${point.gcCode}-${point.id}-${point.foundAt ?? point.placedAt ?? ""}`}
            coordinate={{ latitude: point.latitude, longitude: point.longitude }}
            pinColor={getCacheTypeColor(point.cacheType, point.isOwnHide)}
          >
            <Callout onPress={() => Linking.openURL(`https://coord.info/${point.gcCode}`)}>
              <View style={styles.callout}>
                <Text style={styles.calloutTitle}>{point.gcCode}</Text>
                <Text style={styles.calloutBody}>{point.name}</Text>
                <Text style={styles.calloutMeta}>{point.isOwnHide ? "Own hide" : point.cacheType ?? "Unknown"}</Text>
                {hasDtData(point) ? <Text style={styles.calloutMeta}>D/T {formatShortDt(point.difficulty, point.terrain)}{point.size ? ` · ${point.size}` : ""}</Text> : null}
              </View>
            </Callout>
          </Marker>
        ))}
      </MapView>
    </View>
  );
}

function NativeTrackableMap({ points }: { points: TrackableJourneyPoint[] }) {
  const visible = points.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
  if (visible.length === 0) return <Text style={styles.muted}>No movement coordinates yet.</Text>;
  if (!NATIVE_MAP_AVAILABLE) {
    return <View style={styles.mapUnavailable}><Text style={styles.mapUnavailableTitle}>Map preview unavailable</Text><Text style={styles.muted}>This Android build does not have a Google Maps key. Movement locations remain available in the logbook.</Text></View>;
  }
  const groups = groupTrackableJourneyPoints(visible);
  const colorFor = (type: string) => type === "DROPPED" ? "#f3b34d" : type === "MISSING" ? "#ff8db3" : type === "RETRIEVED" || type === "GRABBED" ? "#d9468f" : "#4ec878";
  return (
    <View style={styles.nativeMapFrame}>
      <MapView style={styles.nativeMap} initialRegion={regionForPoints(visible.map((point) => ({ id: point.id, gcCode: point.gcCode ?? point.trackingCode, name: point.name, cacheType: null, latitude: point.latitude!, longitude: point.longitude! })))} provider={ANDROID_MAP_PROVIDER} showsCompass showsScale>
        {[...groups.entries()].map(([trackableId, entries]) => {
          const ordered = [...entries].sort((left, right) => left.sequence - right.sequence || Date.parse(left.loggedAt) - Date.parse(right.loggedAt));
          if (ordered.length <= 1) return null;
          const coordinates = ordered.map((point) => ({ latitude: point.latitude!, longitude: point.longitude! }));
          return [
            <Polyline key={`route-casing-${trackableId}`} coordinates={coordinates} strokeColor="#10251b" strokeWidth={9} />,
            <Polyline key={`route-highlight-${trackableId}`} coordinates={coordinates} strokeColor="#ffe033" strokeWidth={4} />
          ];
        })}
        {visible.map((point) => (
          <Marker key={point.id} coordinate={{ latitude: point.latitude!, longitude: point.longitude! }} pinColor={colorFor(point.logType)}>
            <Callout>
              <View style={styles.callout}>
                <Text style={styles.calloutTitle}>{point.trackingCode} · {point.logType}</Text>
                <Text style={styles.calloutMeta}>Stop {point.sequence} of {point.sequenceTotal}</Text>
                <Text style={styles.calloutBody}>{point.cacheName ?? point.locationName ?? "Unknown location"}</Text>
                {point.gcCode ? <Text style={styles.calloutMeta}>{point.gcCode}</Text> : null}
                <Text style={styles.calloutMeta}>{point.dateEstimated ? "Date not supplied by KML (file order shown)" : dateText(point.loggedAt)}</Text>
              </View>
            </Callout>
          </Marker>
        ))}
      </MapView>
    </View>
  );
}

function ScratchMapFallback({ buckets, max }: { buckets: any[]; max: number }) {
  const visible = [...buckets].sort((a, b) => (b.count ?? 0) - (a.count ?? 0)).slice(0, 16);
  if (visible.length === 0) {
    return <View style={styles.scratchMapFallback}><Text style={styles.muted}>No scratch coverage yet.</Text></View>;
  }
  return (
    <View style={styles.scratchMapFallback}>
      {visible.map((bucket) => {
        const count = bucket.count ?? 0;
        return (
          <View key={bucket.name} style={styles.scratchFallbackRow}>
            <Text style={styles.scratchFallbackLabel} numberOfLines={1}>{bucket.name}</Text>
            <View style={styles.scratchFallbackTrack}>
              <View style={[styles.scratchFallbackFill, { width: `${Math.max(4, (count / Math.max(1, max)) * 100)}%`, backgroundColor: scratchColor(count, max) }]} />
            </View>
            <Text style={styles.scratchFallbackValue}>{count}</Text>
          </View>
        );
      })}
    </View>
  );
}

function ScratchNativeMap({
  activeCountry,
  boundaryData,
  buckets,
  level,
  max,
  propertyName,
  selectedName,
  onSelect
}: {
  activeCountry: any;
  boundaryData: BoundaryFeatureCollection | null;
  buckets: any[];
  level: ScratchLevel;
  max: number;
  propertyName: string;
  selectedName?: string | null;
  onSelect: (name: string) => void;
}) {
  if (!boundaryData) {
    return <View style={styles.scratchMapLoading}><ActivityIndicator color="#f3b34d" /></View>;
  }
  const locationKey = level === "countries" ? countryNameKey : (name: string) => name;
  const selectedKey = selectedName ? locationKey(selectedName) : null;
  const byName = new Map<string, any>();
  for (const bucket of buckets) {
    const key = locationKey(bucket.name);
    if (!byName.has(key)) byName.set(key, bucket);
  }
  const features = boundaryData.features
    .map((feature) => {
      const featureName = String(feature.properties?.[propertyName] ?? "").trim();
      const key = locationKey(featureName);
      return { feature, featureName, bucket: byName.get(key), isSelected: key === selectedKey };
    })
    .filter((item) => item.featureName)
    .sort((left, right) => Number(Boolean(right.bucket)) - Number(Boolean(left.bucket)));
  const geometryBudget = scratchMapGeometryBudget(level, Platform.OS);
  const polygonCandidates: Array<{
    coordinates: Array<{ latitude: number; longitude: number }>;
    featureName: string;
    locationBucket: LocationBucket;
    isSelected: boolean;
    key: string;
    priority: number;
  }> = [];
  for (const { feature, featureName, bucket, isSelected } of features) {
    const locationBucket = bucket ?? { name: featureName, count: 0 };
    const highlighted = Boolean(bucket) || isSelected;
    const rings = polygonOuterRings(feature, highlighted ? geometryBudget.maxHighlightedPointsPerRing : geometryBudget.maxPointsPerRing);
    const ringAreas = rings.map(scratchRingArea);
    const primaryRingIndex = ringAreas.reduce((largestIndex, area, index) => area > (ringAreas[largestIndex] ?? -1) ? index : largestIndex, 0);
    for (let ringIndex = 0; ringIndex < rings.length; ringIndex += 1) {
      const coordinates = rings[ringIndex]!;
      polygonCandidates.push({
        coordinates,
        featureName,
        locationBucket,
        isSelected,
        key: `${featureName}-${ringIndex}`,
        // Keep covered/selected locations first, then retain mainlands and the
        // largest islands if the native geometry budget is reached.
        priority: (bucket ? 1_000_000 : 0) + (isSelected ? 1_000_000 : 0) + (ringIndex === primaryRingIndex ? 100_000 : 0) + ringAreas[ringIndex]!
      });
    }
  }
  polygonCandidates.sort((left, right) => right.priority - left.priority);
  const polygons: typeof polygonCandidates = [];
  let vertexCount = 0;
  for (const candidate of polygonCandidates) {
    if (polygons.length >= geometryBudget.maxPolygons) break;
    if (vertexCount + candidate.coordinates.length > geometryBudget.maxVertices) continue;
    polygons.push(candidate);
    vertexCount += candidate.coordinates.length;
  }
  const region = regionForScratch(level, boundaryData);
  return (
    <View style={styles.scratchNativeMapFrame}>
      <MapView
        key={`${activeCountry?.name ?? "world"}:${level}:${boundaryData.features.length}`}
        style={styles.nativeMap}
        initialRegion={region}
        provider={ANDROID_MAP_PROVIDER}
        customMapStyle={SCRATCH_GOOGLE_MAP_STYLE}
        toolbarEnabled={false}
        showsCompass
        showsScale
      >
        {polygons.map(({ coordinates, featureName, key, locationBucket, isSelected }) => (
          <Polygon
            key={key}
            coordinates={coordinates}
            fillColor={scratchPolygonFill(locationBucket.count, max)}
            strokeColor={isSelected ? "#fff7de" : "#07110bb8"}
            strokeWidth={isSelected ? 2.5 : 0.65}
            tappable
            onPress={() => onSelect(featureName)}
          />
        ))}
      </MapView>
    </View>
  );
}

function CacheRow({ point }: { point: CachePoint }) {
  return (
    <Pressable onPress={() => Linking.openURL(`https://coord.info/${point.gcCode}`)} style={styles.cacheRow}>
      <Text style={[styles.rowTitle, { color: getCacheTypeColor(point.cacheType, point.isOwnHide) }]}>{point.gcCode} - {point.name}</Text>
      <Text style={styles.muted}>{point.isOwnHide ? "Own hide - " : ""}{point.cacheType ?? "Unknown"}{hasDtData(point) ? ` · D/T ${formatShortDt(point.difficulty, point.terrain)}` : ""} - {point.latitude}, {point.longitude}</Text>
    </Pressable>
  );
}

function ImportRows({ imports, onRetry, retrying }: {
  imports: ImportListItem[];
  onRetry?: (id: string) => Promise<void>;
  retrying?: string | null;
}) {
  if (imports.length === 0) return <Text style={styles.muted}>No import history yet.</Text>;
  return <View>{imports.map((item) => {
    const completed = item.status === "COMPLETED";
    const failed = item.status === "FAILED";
    return <View key={item.id} style={styles.importRow}>
      <View style={styles.flex}>
        <Text style={styles.rowTitle} numberOfLines={1}>{item.fileName}</Text>
        <Text style={styles.muted}>{dateText(item.createdAt)} · {item.source}</Text>
        {completed && item.receipt ? <Text style={styles.muted}>{formatImportReceipt(item.receipt)}</Text> : null}
        {item.errorMessage ? <Text style={styles.importError}>{item.errorMessage}</Text> : null}
        {item.retryable && onRetry ? <SecondaryButton label={retrying === item.id ? "Retrying…" : "Retry import"} onPress={() => void onRetry(item.id)} /> : null}
      </View>
      <Text style={[styles.statusPill, completed && styles.statusPillComplete, failed && styles.statusPillFailed]}>{completed ? "DONE" : item.status}</Text>
    </View>;
  })}</View>;
}

function MilestoneList({ title, rows, labelKey = "label" }: { title: string; rows: any[]; labelKey?: string }) {
  return <Panel title={title}><Rows rows={rows.map((row) => [row[labelKey], row.gcCode, row.name, dateText(row.date)])} /></Panel>;
}

function BadgesPanel({ apiBaseUrl, stats, token }: { apiBaseUrl: string; stats: any; token: string }) {
  const scratch = useApi<{ countries: any[] }>(apiBaseUrl, token, "/map/scratch", { countries: [] });
  const points = useApi<{ points: CachePoint[] }>(apiBaseUrl, token, "/map/caches", { points: [] });
  const trackables = useApi<{ summary?: { byState?: { DISCOVERED?: number } } }>(apiBaseUrl, token, "/trackables", { summary: { byState: {} } });
  const [showAll, setShowAll] = useState(false);
  const [sortMode, setSortMode] = useState("Highest");
  const [sortReversed, setSortReversed] = useState(false);
  const [regionProgress, setRegionProgress] = useState<Record<string, { completed: number; total: number }>>({});
  const [countryFlagCodes, setCountryFlagCodes] = useState<Record<string, string>>({});
  const [failedCountryFlags, setFailedCountryFlags] = useState<Set<string>>(() => new Set());
  const [countryBadgesLoading, setCountryBadgesLoading] = useState(true);

  useEffect(() => {
    if (scratch.loading || points.loading) return;
    let mounted = true;
    setCountryBadgesLoading(true);
    void Promise.all(scratch.data.countries.map(async (country) => {
      const fallbackCompleted = (country.regions ?? []).filter((region: any) => region.name !== "Unknown" && region.count > 0).length;
      const config = await boundaryConfigForLevel("regions", country.name);
      if (!config.isDetail) return [country.name, { completed: fallbackCompleted, total: Math.max(1, fallbackCompleted) }] as const;
      try {
        const boundaries = await loadScratchGeoJson(config.source);
        const total = new Set(boundaries.features
          .map((feature) => String(feature.properties?.[config.propertyName] ?? "").trim())
          .filter((name) => name && name !== "Unknown")).size;
        const derived = await deriveBucketsFromBoundaries(points.data.points, config.source, config.propertyName);
        return [country.name, { completed: derived.length || fallbackCompleted, total: Math.max(1, total) }] as const;
      } catch {
        return [country.name, { completed: fallbackCompleted, total: Math.max(1, fallbackCompleted) }] as const;
      }
    })).then((entries) => {
      if (mounted) {
        setRegionProgress(Object.fromEntries(entries));
        setCountryBadgesLoading(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, [points.data.points, points.loading, scratch.data.countries, scratch.loading]);

  useEffect(() => {
    let mounted = true;
    void Promise.all(scratch.data.countries.map(async (country) => [country.name, await countryFlagCodeForScratch(country.name)] as const))
      .then((entries) => {
        if (!mounted) return;
        setCountryFlagCodes(Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => Boolean(entry[1]))));
      });
    return () => {
      mounted = false;
    };
  }, [scratch.data.countries]);

  const countryBadges = scratch.data.countries
    .map((country) => {
      const regions = country.regions?.filter((region: any) => region.name !== "Unknown") ?? [];
      const progress = regionProgress[country.name];
      const completed = progress?.completed ?? regions.filter((region: any) => region.count > 0).length;
      const total = progress?.total ?? Math.max(1, completed);
      return {
        name: country.name,
        current: total > 0 ? (completed / total) * 100 : 0,
        completed,
        total,
        count: country.count,
        thresholds: countryBadgeThresholds
      };
    })
    .filter((country) => country.completed > 0);
  const direction = sortReversed ? -1 : 1;
  const sortedCountryBadges = [...countryBadges].sort((a, b) => direction * (sortMode === "A-Z"
    ? a.name.localeCompare(b.name)
    : achievedIndex(b) - achievedIndex(a) || b.current - a.current || b.count - a.count || a.name.localeCompare(b.name)));
  const badges = mobileBadges({ ...stats, trackableCount: trackables.data.summary?.byState?.DISCOVERED ?? null }).map((badge) => ({ ...badge, level: achievedIndex(badge) })).sort((a, b) => direction * (sortMode === "A-Z"
    ? a.name.localeCompare(b.name)
    : b.level - a.level || (b.current ?? -1) - (a.current ?? -1) || a.name.localeCompare(b.name)));
  const achieved = badges.filter((badge) => badge.level >= 0).length;
  const countryAchieved = countryBadges.filter((badge) => achievedIndex(badge) >= 0).length;
  return (
    <Panel title="Badges" subtitle={`${countryAchieved + achieved}/${countryBadges.length + badges.length}`}>
      <View style={styles.badgeSortControls}>
        {["Highest", "A-Z"].map((option) => (
          <Pressable key={option} onPress={() => setSortMode(option)} style={[styles.badgeSortButton, sortMode === option && styles.badgeSortButtonActive]}>
            <Text style={[styles.badgeSortButtonText, sortMode === option && styles.badgeSortButtonTextActive]}>{option === "Highest" ? (sortReversed ? "Lowest level" : "Highest level") : (sortReversed ? "Z-A" : "A-Z")}</Text>
          </Pressable>
        ))}
        <Pressable onPress={() => setSortReversed((current) => !current)} style={[styles.badgeSortButton, sortReversed && styles.badgeSortButtonActive]}>
          <Text style={[styles.badgeSortButtonText, sortReversed && styles.badgeSortButtonTextActive]}>{sortReversed ? "Normal" : "Reverse"}</Text>
        </Pressable>
      </View>
      {countryBadges.length > 0 ? (
        <View style={styles.countryBadgeBlock}>
          <View style={styles.badgeSectionHeading}><Text style={styles.sectionLabel}>Country badges</Text><Text style={styles.countryBadgeHeadingIcon}>◎</Text></View>
          <View style={styles.badgeTierStrip}>{badgeTierSummary(countryBadges).map(({ tier, count }) => <Text key={tier} style={styles.badgeTierChip}>{count} {tier.toLowerCase()}</Text>)}</View>
          {sortedCountryBadges.slice(0, showAll ? 30 : 3).map((country) => {
            const level = Math.max(0, achievedIndex(country));
            const palette = badgeTierPalettes[level];
            const flagCode = countryFlagCodes[country.name];
            return (
            <View key={country.name} style={[styles.countryBadgeCard, { borderColor: palette.accent, shadowColor: palette.accent }]}>
              <View style={styles.countryBadgeTopline}>
                <Text style={[styles.countryBadgeTier, { color: palette.light, borderColor: palette.accent, backgroundColor: `${palette.accent}22` }]}>{badgeTiers[level]}</Text>
                <Text style={[styles.countryBadgePercent, { color: palette.light }]}>{Math.round(country.current)}%</Text>
              </View>
              <View style={[styles.countryBadgeMedal, { borderColor: palette.accent, backgroundColor: palette.dark, shadowColor: palette.light }]}>
                <View style={[styles.countryBadgeMedalInner, { borderColor: palette.light }]}>
                  {flagCode && !failedCountryFlags.has(country.name) ? (
                    <Image
                      accessible={false}
                      source={{ uri: `https://flagcdn.com/w160/${flagCode}.png` }}
                      style={styles.countryBadgeFlag}
                      onError={() => setFailedCountryFlags((current) => new Set(current).add(country.name))}
                    />
                  ) : <Text style={[styles.countryBadgeGlobe, { color: palette.light }]}>◎</Text>}
                </View>
              </View>
              <View style={styles.countryBadgeRibbonWrap}>
                <View style={[styles.countryBadgeRibbonTail, styles.countryBadgeRibbonTailLeft, { backgroundColor: palette.dark }]} />
                <View style={[styles.countryBadgeRibbon, { backgroundColor: palette.light, borderColor: palette.dark }]}><Text numberOfLines={1} style={[styles.countryBadgeName, { color: palette.ink }]}>{country.name}</Text></View>
                <View style={[styles.countryBadgeRibbonTail, styles.countryBadgeRibbonTailRight, { backgroundColor: palette.dark }]} />
              </View>
              <Text style={styles.countryBadgeRegions}>{country.completed} of {country.total} regions</Text>
              <View style={styles.countryBadgeProgress}><View style={[styles.countryBadgeProgressFill, { width: `${Math.min(100, country.current)}%`, backgroundColor: palette.light }]} /></View>
            </View>
          );})}
          {countryBadgesLoading ? <ActivityIndicator color="#f3b34d" /> : null}
        </View>
      ) : null}
      <View style={styles.badgeSectionHeading}><Text style={styles.sectionLabel}>Achievement badges</Text><Text style={styles.badgeSectionCount}>{achieved}/{badges.length}</Text></View>
      <View style={styles.badgeTierStrip}>{badgeTierSummary(badges).map(({ tier, count }) => <Text key={tier} style={styles.badgeTierChip}>{count} {tier.toLowerCase()}</Text>)}</View>
      {badges.slice(0, showAll ? badges.length : 6).map((badge) => {
        const tier = badge.level >= 0 ? badgeTiers[badge.level] : "Locked";
        const palette = badge.level >= 0 ? badgeTierPalettes[badge.level] : { accent: "#3c473e", light: "#66736b", dark: "#26322a", ink: "#91a79c" };
        return (
          <View key={badge.id} style={[styles.badgeRow, badge.level >= 0 && { backgroundColor: `${palette.accent}12`, borderColor: `${palette.accent}55` }]}>
            <View style={styles.badgeHeader}>
              <View style={styles.badgePortraitWrap}>
                <View style={[styles.badgePortrait, { backgroundColor: palette.accent, borderColor: palette.dark }]}>
                  <View style={[styles.badgePortraitInner, { backgroundColor: palette.light }]}><Text style={[styles.badgePortraitMark, { color: palette.ink }]}>{badgeMarks[badge.id] ?? "★"}</Text></View>
                </View>
                <View style={[styles.badgePortraitRibbon, { backgroundColor: badge.level >= 0 ? "#efe4a6" : "#465248" }]}><Text numberOfLines={1} style={[styles.badgePortraitRibbonText, badge.level < 0 && styles.badgePortraitRibbonTextLocked]}>{badge.name.replace(/^The /, "")}</Text></View>
              </View>
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>{badge.name}</Text>
                <Text style={styles.muted}>{tier} - {badge.metric}</Text>
              </View>
              <View style={styles.badgeNumbers}>
                <View style={styles.badgeNumberGroup}><Text style={styles.badgeNumberLabel}>CURRENT</Text><Text style={styles.badgeNumber}>{text(badge.current ?? "--")}</Text></View>
                <View style={styles.badgeNumberGroup}><Text style={styles.badgeNumberLabel}>REMAINING</Text><Text style={styles.badgeRemaining}>{remainingForBadge(badge)}</Text></View>
              </View>
            </View>
            <View style={styles.badgeCells}>
              {badge.thresholds.map((threshold, index) => (
                <View key={`${badge.id}-${threshold}`} style={[styles.badgeCell, index <= badge.level && styles.badgeCellEarned, index === badge.level && styles.badgeCellCurrent]} />
              ))}
            </View>
          </View>
        );
      })}
      {badges.length > 6 || countryBadges.length > 3 ? <SecondaryButton label={showAll ? "Show highlights only" : `View all ${badges.length} badges`} onPress={() => setShowAll((current) => !current)} /> : null}
    </Panel>
  );
}

function LoadState({ loading, error }: { loading: boolean; error: string | null }) {
  if (loading) return <ActivityIndicator color="#f3b34d" style={styles.loader} />;
  if (error) return <Text style={styles.error}>{error}</Text>;
  return null;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#08120e" },
  safeCenter: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#08120e" },
  authPage: { flexGrow: 1, justifyContent: "center", padding: 22, gap: 14 },
  authBrand: { flexDirection: "row", alignItems: "center", gap: 12 },
  authBrandIcon: { width: 54, height: 54, borderRadius: 12 },
  brand: { color: "#f3b34d", fontSize: 42, fontWeight: "900" },
  brandSmall: { color: "#f2f8f4", fontSize: 19, fontWeight: "900", letterSpacing: -0.5 },
  shellHeader: { minHeight: 62, paddingHorizontal: 18, paddingVertical: 9, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderColor: "#193126" },
  brandLockup: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10, marginRight: 12 },
  headerBrandIcon: { width: 35, height: 35, borderRadius: 10 },
  headerBrandText: { flex: 1, minWidth: 0 },
  shellContext: { color: "#799387", fontSize: 11, fontWeight: "700", marginTop: 1 },
  avatarButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "#173126", borderWidth: 1, borderColor: "#345444" },
  avatarText: { color: "#f3b34d", fontSize: 15, fontWeight: "900" },
  bottomNav: { minHeight: 68, flexDirection: "row", alignItems: "center", justifyContent: "space-around", paddingHorizontal: 6, paddingTop: 6, paddingBottom: 4, backgroundColor: "#0b1812", borderTopWidth: 1, borderColor: "#1b3629" },
  bottomNavItem: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 },
  bottomNavIcon: { minWidth: 38, height: 27, paddingHorizontal: 10, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  bottomNavIconActive: { backgroundColor: "#f3b34d" },
  bottomNavGlyph: { color: "#8fa69a", fontSize: 18, lineHeight: 21, fontWeight: "900" },
  bottomNavGlyphActive: { color: "#142018" },
  bottomNavLabel: { color: "#778e82", fontSize: 10, fontWeight: "700" },
  bottomNavLabelActive: { color: "#e9f2ec" },
  content: { flex: 1 },
  contentInner: { paddingHorizontal: 17, paddingTop: 20, paddingBottom: 30, gap: 15 },
  virtualListInner: { paddingBottom: 30 },
  virtualListHeader: { gap: 15 },
  virtualSectionHeader: { gap: 5, paddingTop: 8, paddingBottom: 8, backgroundColor: "#08120e" },
  virtualSectionFooter: { gap: 8, paddingBottom: 4 },
  virtualRow: { backgroundColor: "#0d1f17" },
  virtualEmpty: { color: "#91a79c", paddingVertical: 12 },
  virtualListFooter: { paddingTop: 8 },
  pageTitle: { marginBottom: 3, gap: 3 },
  eyebrow: { color: "#83a393", fontSize: 11, textTransform: "uppercase", letterSpacing: 1.1, fontWeight: "900" },
  title: { color: "#f1f8f3", fontSize: 32, lineHeight: 37, letterSpacing: -1, fontWeight: "900" },
  muted: { color: "#91a79c", fontSize: 13 },
  heroCard: { minHeight: 238, overflow: "hidden", borderRadius: 24, padding: 20, justifyContent: "flex-end", backgroundColor: "#1d5534", borderWidth: 1, borderColor: "#34714d" },
  heroGlow: { position: "absolute", width: 210, height: 210, borderRadius: 105, right: -60, top: -85, backgroundColor: "#377a4e", opacity: 0.72 },
  heroKicker: { color: "#c9e2d3", fontSize: 11, fontWeight: "900", letterSpacing: 1.2 },
  heroValue: { color: "#fff8e9", fontSize: 62, lineHeight: 68, letterSpacing: -2.5, fontWeight: "900" },
  heroLabel: { color: "#d2e4d8", fontSize: 14, fontWeight: "700" },
  heroActions: { flexDirection: "row", gap: 9, marginTop: 19 },
  heroPrimaryAction: { backgroundColor: "#f3b34d", borderRadius: 13, paddingHorizontal: 15, paddingVertical: 12 },
  heroPrimaryActionText: { color: "#172016", fontWeight: "900" },
  heroSecondaryAction: { backgroundColor: "#143b25", borderRadius: 13, paddingHorizontal: 15, paddingVertical: 12 },
  heroSecondaryActionText: { color: "#ecf7ef", fontWeight: "900" },
  quickActions: { flexDirection: "row", gap: 8 },
  quickAction: { flex: 1, minWidth: 0, minHeight: 72, alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 15, backgroundColor: "#0f2119", borderWidth: 1, borderColor: "#203c2f" },
  quickActionIcon: { color: "#f3b34d", fontSize: 19, fontWeight: "900" },
  quickActionLabel: { color: "#c8d7ce", fontSize: 10, fontWeight: "800", textAlign: "center" },
  exploreIntro: { borderRadius: 18, backgroundColor: "#163525", borderWidth: 1, borderColor: "#28543b", padding: 17, gap: 4 },
  exploreIntroTitle: { color: "#f1f8f3", fontSize: 19, fontWeight: "900" },
  exploreIntroText: { color: "#a8bdb1", fontSize: 13, lineHeight: 19 },
  exploreGroup: { gap: 11, marginTop: 4 },
  exploreGroupHeading: { gap: 2, paddingHorizontal: 2 },
  exploreGroupTitle: { color: "#e8f2eb", fontSize: 17, fontWeight: "900" },
  featureGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  featureCard: { width: "48%", minHeight: 145, borderRadius: 18, padding: 15, justifyContent: "flex-end", backgroundColor: "#0e2118", borderWidth: 1, borderColor: "#234234" },
  featureCardTop: { position: "absolute", left: 14, right: 14, top: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  featureIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: "#1b422d", alignItems: "center", justifyContent: "center" },
  featureIconText: { color: "#f3b34d", fontSize: 17, fontWeight: "900" },
  featureArrow: { color: "#6f8d7d", fontSize: 17, fontWeight: "900" },
  featureTitle: { color: "#edf6f0", fontSize: 15, fontWeight: "900" },
  featureSubtitle: { color: "#839b8f", fontSize: 11, lineHeight: 15, marginTop: 3 },
  pressed: { opacity: 0.68, transform: [{ scale: 0.98 }] },
  authAlternative: { color: "#91a79c", fontSize: 13, textAlign: "center" },
  note: { color: "#dce8df", backgroundColor: "#10251b", borderRadius: 8, padding: 12 },
  error: { color: "#ffb4a8", backgroundColor: "#421c17", borderRadius: 8, padding: 12 },
  field: { gap: 6 },
  fieldLabel: { color: "#c9d8cf", fontWeight: "800" },
  input: { borderWidth: 1, borderColor: "#294839", borderRadius: 13, color: "#eef8f0", backgroundColor: "#0c1b14", paddingHorizontal: 14, paddingVertical: 13 },
  serverCard: { backgroundColor: "#0d1f17", borderColor: "#1d3a2c", borderWidth: 1, borderRadius: 18, padding: 16, gap: 11 },
  serverSummary: { flexDirection: "row", alignItems: "center", gap: 12 },
  serverLabel: { color: "#91a79c", fontSize: 12, fontWeight: "800", textTransform: "uppercase" },
  serverHost: { color: "#edf7ef", fontSize: 16, fontWeight: "900", marginTop: 2 },
  connectionBadge: { backgroundColor: "#59441b", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  connectionBadgeConnected: { backgroundColor: "#1e5a36" },
  connectionBadgeError: { backgroundColor: "#6b2922" },
  connectionBadgeText: { color: "#f3f7f4", fontSize: 11, fontWeight: "900" },
  serverChangeButton: { alignSelf: "flex-start", paddingVertical: 4 },
  serverEditor: { borderTopWidth: 1, borderColor: "#294839", paddingTop: 12, gap: 10 },
  textArea: { minHeight: 110, textAlignVertical: "top" },
  primaryButton: { backgroundColor: "#f3b34d", borderRadius: 13, paddingVertical: 14, alignItems: "center", marginTop: 4 },
  primaryButtonText: { color: "#172016", fontWeight: "900" },
  secondaryButton: { borderColor: "#365346", borderWidth: 1, borderRadius: 13, paddingVertical: 13, paddingHorizontal: 12, alignItems: "center", marginTop: 4 },
  secondaryButtonDanger: { borderColor: "#8d4339" },
  secondaryButtonText: { color: "#dce8df", fontWeight: "900" },
  textButton: { padding: 8, alignItems: "center" },
  textButtonText: { color: "#f3b34d", fontWeight: "800" },
  panel: { backgroundColor: "#0d1f17", borderColor: "#1d3a2c", borderWidth: 1, borderRadius: 18, padding: 16, gap: 13 },
  panelHeading: { gap: 2 },
  panelTitle: { color: "#edf7ef", fontSize: 18, letterSpacing: -0.3, fontWeight: "900" },
  statGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  statCard: { width: "48%", minHeight: 83, justifyContent: "center", backgroundColor: "#10251b", borderColor: "#234536", borderWidth: 1, borderRadius: 16, padding: 14 },
  statValue: { color: "#f3b34d", fontSize: 25, letterSpacing: -0.6, fontWeight: "900" },
  bars: { gap: 8 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  barLabel: { color: "#c9d8cf", width: 88, fontSize: 12, fontWeight: "700" },
  barTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: "#1a3327", overflow: "hidden" },
  barFill: { height: "100%", backgroundColor: "#f3b34d" },
  barValue: { color: "#dce8df", width: 48, textAlign: "right", fontWeight: "800" },
  keyValue: { borderTopWidth: 1, borderColor: "#1b3729", paddingVertical: 10, gap: 4 },
  keyValueText: { color: "#edf7ef", fontWeight: "800" },
  rowLine: { borderTopWidth: 1, borderColor: "#1b3729", paddingVertical: 10, gap: 3 },
  rowTitle: { color: "#edf7ef", fontWeight: "800" },
  breakdownGroup: { borderTopWidth: 1, borderColor: "#1b3729" },
  breakdownToggle: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9 },
  breakdownChevron: { width: 28, height: 28, borderRadius: 14, overflow: "hidden", color: "#f3b34d", backgroundColor: "#173326", textAlign: "center", lineHeight: 27, fontSize: 19, fontWeight: "700" },
  breakdownContent: { paddingBottom: 14 },
  sectionLabel: { color: "#dce8df", fontWeight: "900", marginTop: 6 },
  segmented: { flexDirection: "row", gap: 5, backgroundColor: "#10251b", borderRadius: 14, padding: 4 },
  segmentButton: { flex: 1, borderRadius: 11, paddingVertical: 10, alignItems: "center" },
  segmentButtonActive: { backgroundColor: "#f3b34d" },
  segmentButtonCorrect: { backgroundColor: "#3da66a" },
  segmentButtonWrong: { backgroundColor: "#c9564c" },
  segmentText: { color: "#b9c8bf", fontWeight: "800", textTransform: "capitalize" },
  segmentTextActive: { color: "#172016" },
  segmentTextStatusActive: { color: "#ffffff" },
  actionRow: { flexDirection: "row", gap: 10, alignItems: "stretch" },
  inlineForm: { flexDirection: "row", gap: 8, alignItems: "center" },
  smallButton: { backgroundColor: "#f3b34d", borderRadius: 8, paddingHorizontal: 15, paddingVertical: 12 },
  smallButtonText: { color: "#172016", fontWeight: "900" },
  selectedRow: { backgroundColor: "#1b3929", borderWidth: 2, borderColor: "#f3b34d", paddingHorizontal: 11, paddingVertical: 11, borderRadius: 12, marginTop: 5 },
  selectedRowTitle: { color: "#fff2cf" },
  selectedRowMeta: { color: "#c8d8ce" },
  cacheRowHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cacheRowAction: { color: "#f3b34d", fontSize: 12, fontWeight: "900" },
  mysteryBackButton: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  mysteryBackButtonText: { color: "#f3b34d", fontSize: 15, fontWeight: "900" },
  chip: { color: "#dce8df", backgroundColor: "#173326", alignSelf: "flex-start", paddingHorizontal: 9, paddingVertical: 6, borderRadius: 14, marginBottom: 4 },
  attemptRow: { flexDirection: "row", gap: 10, alignItems: "center", borderWidth: 1, borderColor: "#294839", borderRadius: 12, backgroundColor: "#102119", paddingHorizontal: 12, paddingVertical: 12 },
  attemptRowCorrect: { borderColor: "#3da66a", backgroundColor: "#123322" },
  attemptRowWrong: { borderColor: "#a94a43", backgroundColor: "#321c19" },
  attemptHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  attemptCoordinate: { flex: 1, color: "#edf7ef", fontWeight: "900", fontSize: 15 },
  attemptCoordinateCorrect: { color: "#92e7ad" },
  attemptCoordinateWrong: { color: "#ffaaa1", textDecorationLine: "line-through" },
  attemptStatus: { color: "#dce8df", backgroundColor: "#294839", borderRadius: 999, overflow: "hidden", paddingHorizontal: 9, paddingVertical: 5, fontSize: 10, fontWeight: "900" },
  attemptStatusCorrect: { color: "#eaffef", backgroundColor: "#287847" },
  attemptStatusWrong: { color: "#fff1ef", backgroundColor: "#8e3932" },
  correctCoordinate: { color: "#a9efbf", fontWeight: "900", marginTop: 6 },
  attemptMeta: { color: "#91a79c", fontSize: 12, marginTop: 5 },
  routeGroup: { borderTopWidth: 1, borderColor: "#294839", paddingTop: 14, marginTop: 6, gap: 3 },
  travelResults: { gap: 9, borderTopWidth: 1, borderColor: "#294839", paddingTop: 14 },
  travelResultHeading: { flexDirection: "row", alignItems: "center", gap: 10 },
  travelResultCount: { color: "#f3b34d", fontSize: 12, fontWeight: "900" },
  travelRecommendation: { flexDirection: "row", alignItems: "center", gap: 10, padding: 11, borderWidth: 1, borderColor: "#233f32", borderRadius: 12, backgroundColor: "#0b1912" },
  travelRecommendationSelected: { borderColor: "#4a8a65", backgroundColor: "#132d20" },
  travelCheck: { width: 24, height: 24, borderRadius: 7, borderWidth: 1, borderColor: "#50675b", alignItems: "center", justifyContent: "center" },
  travelCheckSelected: { borderColor: "#f3b34d", backgroundColor: "#f3b34d" },
  travelCheckText: { color: "#172016", fontWeight: "900" },
  extremeGrid: { gap: 9 },
  extremeCard: { minHeight: 78, flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderWidth: 1, borderColor: "#233f32", borderRadius: 13, backgroundColor: "#0b1912" },
  extremeCardFound: { borderColor: "#427958", backgroundColor: "#122c1f" },
  extremeMark: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "#243a2e", borderWidth: 1, borderColor: "#4b6256" },
  extremeMarkFound: { backgroundColor: "#f3b34d", borderColor: "#f3b34d" },
  extremeMarkText: { color: "#edf7ef", fontSize: 17, fontWeight: "900" },
  extremeLabel: { color: "#f3b34d", fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.7 },
  mysteryImage: { width: "100%", height: 210, borderRadius: 8, backgroundColor: "#14271d" },
  linkText: { color: "#f3b34d", fontWeight: "800" },
  dtChart: { gap: 6 },
  dtAxisTitle: { color: "#dce8df", fontSize: 12, fontWeight: "900" },
  dtMatrix: { width: "100%", gap: 3 },
  dtRow: { flexDirection: "row", alignItems: "center", gap: 3 },
  dtRowLabel: { width: 28, color: "#b9c8bf", fontSize: 9, textAlign: "right", paddingRight: 3, fontWeight: "800" },
  dtColumnLabel: { flex: 1, color: "#b9c8bf", fontSize: 8, textAlign: "center", fontWeight: "800" },
  dtCell: { flex: 1, aspectRatio: 1, borderRadius: 4, alignItems: "center", justifyContent: "center" },
  dtText: { color: "#dce8df", fontSize: 9, fontWeight: "800" },
  dtTextStrong: { color: "#172016", fontWeight: "900" },
  dtTerrainTitle: { color: "#dce8df", fontSize: 12, fontWeight: "900", textAlign: "right", marginTop: 3 },
  calendarWrap: { gap: 10 },
  calendarGrid: { gap: 8 },
  calendarMonth: { flexDirection: "row", alignItems: "center", gap: 8 },
  calendarMonthLabel: { width: 30, color: "#c9d8cf", fontSize: 11, fontWeight: "800" },
  calendarDays: { flex: 1, flexDirection: "row", gap: 2 },
  calendarCell: { flex: 1, aspectRatio: 0.8, borderRadius: 2, backgroundColor: "#244535" },
  calendarCellFilled: { backgroundColor: "#f3b34d" },
  monthMatrix: { gap: 8 },
  monthMatrixRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  monthMatrixYear: { width: 42, color: "#c9d8cf", fontWeight: "800" },
  monthMatrixCells: { flex: 1, flexDirection: "row", gap: 4 },
  monthMatrixCell: { flex: 1, aspectRatio: 1, borderRadius: 3, backgroundColor: "#244535" },
  mapLegend: { flexDirection: "row", alignItems: "center", gap: 13, paddingHorizontal: 2 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  mapHint: { flex: 1, color: "#6f8a7c", fontSize: 10, textAlign: "right" },
  nativeMapFrame: { height: 320, borderRadius: 8, overflow: "hidden", backgroundColor: "#14271d" },
  scratchNativeMapFrame: { height: 420, borderRadius: 8, overflow: "hidden", backgroundColor: "#14271d" },
  nativeMap: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  mapUnavailable: { minHeight: 180, borderRadius: 14, padding: 18, justifyContent: "center", gap: 6, backgroundColor: "#14271d", borderWidth: 1, borderColor: "#294839" },
  mapUnavailableTitle: { color: "#edf7ef", fontSize: 17, fontWeight: "900" },
  scratchMapLoading: { height: 420, borderRadius: 8, backgroundColor: "#14271d", alignItems: "center", justifyContent: "center" },
  scratchMapFallback: { minHeight: 320, borderRadius: 8, backgroundColor: "#14271d", padding: 12, gap: 9, justifyContent: "center" },
  scratchFallbackRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  scratchFallbackLabel: { width: 92, color: "#dce8df", fontWeight: "800", fontSize: 12 },
  scratchFallbackTrack: { flex: 1, height: 10, borderRadius: 999, overflow: "hidden", backgroundColor: "#244535" },
  scratchFallbackFill: { height: "100%", borderRadius: 999 },
  scratchFallbackValue: { width: 34, color: "#9fb0a6", textAlign: "right", fontWeight: "800", fontSize: 12 },
  callout: { width: 190, gap: 3 },
  calloutTitle: { color: "#172016", fontWeight: "900", fontSize: 15 },
  calloutBody: { color: "#172016", fontWeight: "700" },
  calloutMeta: { color: "#476052", fontSize: 12 },
  cacheRow: { borderTopWidth: 1, borderColor: "#1b3729", paddingVertical: 10, gap: 3 },
  countryRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderTopWidth: 1, borderColor: "#1b3729" },
  countryRowActive: { backgroundColor: "#132c20" },
  countrySwatch: { width: 18, height: 32, borderRadius: 4, backgroundColor: "#f3b34d" },
  importRow: { flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderColor: "#1b3729", paddingVertical: 10 },
  trackableRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderTopWidth: 1, borderColor: "#1b3729", paddingVertical: 12 },
  trackableFilter: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  horizontalFilterContent: { gap: 6, paddingVertical: 2 },
  trackableFilterButton: { borderWidth: 1, borderColor: "#365346", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  trackableFilterButtonActive: { borderColor: "#f3b34d", backgroundColor: "#f3b34d" },
  trackableFilterText: { color: "#b9c8bf", fontSize: 12, fontWeight: "800" },
  trackableFilterTextActive: { color: "#172016" },
  trackableCode: { color: "#5fbf85", fontFamily: "monospace", fontSize: 12, fontWeight: "800", marginTop: 2 },
  trackableActions: { alignItems: "stretch", gap: 5 },
  trackableWarning: { color: "#ffb4a8", fontSize: 12, fontWeight: "800", marginTop: 3 },
  importError: { color: "#ffb4a8", fontSize: 12, marginTop: 3 },
  statusPill: { color: "#3c2d0c", backgroundColor: "#f3b34d", borderRadius: 999, overflow: "hidden", paddingHorizontal: 9, paddingVertical: 5, fontSize: 10, fontWeight: "900" },
  statusPillComplete: { color: "#dff8e8", backgroundColor: "#22613b" },
  statusPillFailed: { color: "#ffe4df", backgroundColor: "#7a3128" },
  toggleRow: { borderTopWidth: 1, borderColor: "#1b3729", paddingVertical: 10 },
  toggleRowActive: { backgroundColor: "#172f23" },
  badgeSortControls: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6, marginTop: -42, marginBottom: 9, marginLeft: 95, minHeight: 34 },
  badgeSortButton: { minHeight: 32, justifyContent: "center", paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: "#294839", borderRadius: 8, backgroundColor: "#10251b" },
  badgeSortButtonActive: { borderColor: "#4a8a65", backgroundColor: "#173b28" },
  badgeSortButtonText: { color: "#c7d5cc", fontSize: 11, fontWeight: "800" },
  badgeSortButtonTextActive: { color: "#edf7ef" },
  badgeSectionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 5 },
  badgeSectionCount: { color: "#f3b34d", fontWeight: "900" },
  countryBadgeHeadingIcon: { color: "#cbd9d0", fontSize: 20, fontWeight: "900" },
  badgeTierStrip: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 8, rowGap: 3, paddingHorizontal: 8, paddingVertical: 7, borderWidth: 1, borderColor: "#523c20", borderRadius: 6, backgroundColor: "#211c12" },
  badgeTierChip: { color: "#d6ab68", minWidth: "22%", fontSize: 9, fontWeight: "800" },
  countryBadgeBlock: { gap: 9 },
  countryBadgeCard: { minHeight: 205, alignItems: "center", gap: 7, overflow: "hidden", borderWidth: 1, borderRadius: 12, backgroundColor: "#10231a", paddingHorizontal: 14, paddingTop: 12, paddingBottom: 13, shadowOpacity: 0.13, shadowRadius: 12, elevation: 2 },
  countryBadgeTopline: { width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  countryBadgeTier: { overflow: "hidden", borderWidth: 1, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 3, fontSize: 10, fontWeight: "900", letterSpacing: 0.8, textTransform: "uppercase" },
  countryBadgePercent: { fontSize: 11, fontWeight: "800" },
  countryBadgeMedal: { width: 82, height: 82, marginTop: -1, marginBottom: -5, borderRadius: 41, borderWidth: 5, alignItems: "center", justifyContent: "center", shadowOpacity: 0.42, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  countryBadgeMedalInner: { width: 66, height: 66, overflow: "hidden", borderRadius: 33, borderWidth: 2, alignItems: "center", justifyContent: "center", backgroundColor: "#e8eee9" },
  countryBadgeFlag: { width: 66, height: 66, borderRadius: 33, resizeMode: "cover" },
  countryBadgeGlobe: { fontSize: 32, fontWeight: "900" },
  countryBadgeRibbonWrap: { width: "100%", minHeight: 29, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  countryBadgeRibbon: { width: "88%", minHeight: 27, zIndex: 2, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, paddingVertical: 4, borderWidth: 1, shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 4, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  countryBadgeRibbonTail: { position: "absolute", width: 24, height: 20, top: 7, zIndex: 1 },
  countryBadgeRibbonTailLeft: { left: 0, transform: [{ rotate: "8deg" }] },
  countryBadgeRibbonTailRight: { right: 0, transform: [{ rotate: "-8deg" }] },
  countryBadgeName: { width: "100%", fontSize: 14, lineHeight: 17, fontWeight: "900", textAlign: "center" },
  countryBadgeRegions: { width: "100%", marginTop: 1, color: "#91a79c", fontSize: 11, textAlign: "center" },
  countryBadgeProgress: { width: "100%", height: 4, marginTop: 2, borderRadius: 999, overflow: "hidden", backgroundColor: "#1a3327" },
  countryBadgeProgressFill: { height: "100%", borderRadius: 999, backgroundColor: "#f3b34d" },
  badgeRow: { minHeight: 142, borderWidth: 1, borderColor: "#23392e", borderRadius: 8, backgroundColor: "#102119", padding: 12, gap: 10 },
  badgeHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  badgePortraitWrap: { width: 80, flexShrink: 0, alignItems: "center" },
  badgePortrait: { width: 64, height: 64, borderRadius: 32, backgroundColor: "#1a3327", borderWidth: 2, alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 5, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  badgePortraitInner: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#07110b2e" },
  badgePortraitMark: { fontSize: 24, fontWeight: "900" },
  badgePortraitRibbon: { width: 80, minHeight: 17, marginTop: -8, zIndex: 2, justifyContent: "center", paddingHorizontal: 5, paddingVertical: 2, borderWidth: 1, borderColor: "#07110bb3", shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 2, elevation: 2 },
  badgePortraitRibbonText: { color: "#07110b", fontSize: 7, lineHeight: 9, fontWeight: "900", textAlign: "center" },
  badgePortraitRibbonTextLocked: { color: "#c0cec5" },
  badgeNumbers: { width: 58, gap: 5, alignItems: "flex-end" },
  badgeNumberGroup: { alignItems: "flex-end" },
  badgeNumberLabel: { color: "#71877b", fontSize: 7, fontWeight: "900" },
  badgeNumber: { color: "#f3b34d", fontWeight: "900" },
  badgeRemaining: { color: "#b9c8bf", fontSize: 11, fontWeight: "800" },
  badgeCells: { flexDirection: "row", gap: 5 },
  badgeCell: { flex: 1, height: 8, borderRadius: 4, backgroundColor: "#1a3327" },
  badgeCellEarned: { backgroundColor: "#c88935" },
  badgeCellCurrent: { backgroundColor: "#f3b34d" },
  danger: { color: "#ffb4a8", fontWeight: "900" },
  loader: { padding: 14 },
  flex: { flex: 1 },
  challengeStatusRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8 },
  challengeResult: { gap: 10, borderTopWidth: 1, borderColor: "#1b3729", paddingTop: 12, marginTop: 4 },
  challengeRule: { gap: 3, borderWidth: 1, borderColor: "#233f32", borderRadius: 12, backgroundColor: "#0b1912", padding: 12 },
  proofBox: { color: "#edf7ef", backgroundColor: "#0b1912", borderWidth: 1, borderColor: "#233f32", borderRadius: 12, padding: 12, fontSize: 13, lineHeight: 19 }
});
