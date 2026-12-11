import {
  DEFAULT_MYSTERY_AI_CHECKER_MODE,
  latestMysterySolution,
  mysteryAiCheckerInstruction,
  normalizeMysteryAiCheckerMode,
  type MysteryAiCheckerMode
} from "@geostats/shared";
import { normalizeMysteryArea } from "./mystery-area.ts";
import { formatMysteryCoordinate } from "./mystery-cache-merge.ts";

export const MYSTERY_AI_CHECKER_MODE_STORAGE_KEY = "geostats:mysteries:ai-checker-mode";

export type WebAiMysteryAttempt = {
  kind?: "coordinate" | "keyword" | "approach";
  latitude?: number;
  longitude?: number;
  answer?: string;
  finalLatitude?: number;
  finalLongitude?: number;
  state: "correct" | "wrong" | "unchecked" | "planned";
  note?: string;
};

export type WebAiMystery = {
  gcCode: string;
  name: string;
  locality?: string;
  area?: string;
  county?: string;
  region?: string;
  country?: string;
  publishedLatitude: number;
  publishedLongitude: number;
  listingText?: string;
  listingImageUrls?: string[];
  clues: string[];
  notes: string;
  fieldNotes?: string;
  attempts: WebAiMysteryAttempt[];
};

function attemptKind(attempt: WebAiMysteryAttempt) {
  return attempt.kind === "keyword" || attempt.kind === "approach" ? attempt.kind : "coordinate";
}

function attemptKindLabel(attempt: WebAiMysteryAttempt) {
  if (attemptKind(attempt) === "keyword") return "Keyword";
  if (attemptKind(attempt) === "approach") return "Approach";
  return "Coordinate";
}

function attemptInputLabel(attempt: WebAiMysteryAttempt) {
  const hasCoord = Number.isFinite(attempt.latitude) && Number.isFinite(attempt.longitude);
  return attemptKind(attempt) !== "coordinate"
    ? attempt.answer || attemptKindLabel(attempt)
    : hasCoord
      ? formatMysteryCoordinate(attempt.latitude!, attempt.longitude!)
      : "Coordinate";
}

function revealedCoordinate(attempt: WebAiMysteryAttempt) {
  return Number.isFinite(attempt.finalLatitude) && Number.isFinite(attempt.finalLongitude)
    ? { latitude: attempt.finalLatitude!, longitude: attempt.finalLongitude! }
    : null;
}

function locationLabel(cache: WebAiMystery) {
  return [cache.locality, cache.area, cache.county, cache.region, cache.country]
    .map(normalizeMysteryArea)
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .join(", ");
}

export function buildMysteryAiPrompt(
  cache: WebAiMystery,
  checkerMode: MysteryAiCheckerMode = DEFAULT_MYSTERY_AI_CHECKER_MODE
): string {
  const mode = normalizeMysteryAiCheckerMode(checkerMode);
  const worked = cache.attempts.filter((attempt) => attempt.state === "correct");
  const failed = cache.attempts.filter((attempt) => attempt.state === "wrong");
  const planned = cache.attempts.filter((attempt) => attempt.state === "planned");
  const unknown = cache.attempts.filter((attempt) => attempt.state === "unchecked");
  const lineForAttempt = (attempt: WebAiMysteryAttempt) => {
    const revealed = revealedCoordinate(attempt);
    return `- ${attemptKindLabel(attempt)}: ${attemptInputLabel(attempt)}${attempt.note ? ` — ${attempt.note}` : ""}${revealed ? ` (revealed final coordinates: ${formatMysteryCoordinate(revealed.latitude, revealed.longitude)})` : ""}`;
  };
  const final = latestMysterySolution(cache.attempts);
  const hasAttempts = cache.attempts.length > 0;
  const location = locationLabel(cache);
  const context = [
    `Cache: ${cache.gcCode} — ${cache.name}`,
    `Geocache link: https://coord.info/${cache.gcCode}`,
    location ? `Location: ${location}` : "",
    `Published coordinates: ${formatMysteryCoordinate(cache.publishedLatitude, cache.publishedLongitude)}`,
    final ? `Known final coordinates: ${formatMysteryCoordinate(final.latitude, final.longitude)}` : ""
  ].filter(Boolean).join("\n");

  const closing =
    mode === "ai"
      ? hasAttempts
        ? "Suggest and test useful next attempts that are different from everything already tried, and explain your reasoning."
        : "Work through promising first attempts, test your best candidates in the checker if available, and explain the reasoning behind each one."
      : hasAttempts
        ? "Suggest useful next attempts for me to test in the checker and explain why they are different from everything already tried."
        : "Suggest useful first attempts for me to test in the checker and explain the reasoning behind each one.";

  return [
    hasAttempts
      ? "Help me continue solving this geocaching mystery without repeating previous attempts."
      : "Help me start solving this geocaching mystery. Analyze the available information and propose promising first attempts.",
    context,
    `DIDN'T WORK (${failed.length})\n${failed.length ? failed.map(lineForAttempt).join("\n") : "- None"}`,
    `WORKED (${worked.length})\n${worked.length ? worked.map(lineForAttempt).join("\n") : "- None"}`,
    planned.length ? `NOT TRIED YET\n${planned.map(lineForAttempt).join("\n")}` : "",
    unknown.length ? `RESULT UNKNOWN (${unknown.length})\n${unknown.map(lineForAttempt).join("\n")}` : "",
    cache.listingText ? `LISTING\n${cache.listingText}` : "",
    cache.listingImageUrls?.length ? `LISTING IMAGE LINKS\n${cache.listingImageUrls.join("\n")}` : "",
    cache.clues.length ? `CLUES\n${cache.clues.map((clue) => `- ${clue}`).join("\n")}` : "",
    cache.notes.trim() ? `SOLUTION\n${cache.notes.trim()}` : "",
    (cache.fieldNotes ?? "").trim() ? `FIELD NOTES\n${(cache.fieldNotes ?? "").trim()}` : "",
    mysteryAiCheckerInstruction(mode),
    closing
  ].filter(Boolean).join("\n\n");
}
