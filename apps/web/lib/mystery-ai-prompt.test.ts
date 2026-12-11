import assert from "node:assert/strict";
import test from "node:test";
import { buildMysteryAiPrompt, type WebAiMystery } from "./mystery-ai-prompt.ts";

const sampleMystery: WebAiMystery = {
  gcCode: "GC12345",
  name: "Cipher Puzzle",
  area: "Stockholm",
  country: "Sweden",
  publishedLatitude: 59.3293,
  publishedLongitude: 18.0686,
  listingText: "Decode the hidden numbers.",
  clues: ["Starts with N 59"],
  notes: "Checked Caesar shift",
  fieldNotes: "Bring tweezers",
  attempts: [
    { kind: "coordinate", latitude: 59.33, longitude: 18.07, state: "wrong", note: "Off by 1" },
    { kind: "keyword", answer: "alpha", state: "planned" }
  ]
};

test("buildMysteryAiPrompt defaults to telling the AI not to test in the checker", () => {
  const prompt = buildMysteryAiPrompt(sampleMystery);

  assert.match(prompt, /Cache: GC12345 — Cipher Puzzle/);
  assert.match(prompt, /DIDN'T WORK \(1\)/);
  assert.match(prompt, /CHECKER TESTING/);
  assert.match(prompt, /Do not test candidate coordinates or keywords in the checker yourself/i);
  assert.match(prompt, /for me to test in the checker/i);
});

test("buildMysteryAiPrompt switches instructions when the user lets AI test in the checker", () => {
  const prompt = buildMysteryAiPrompt(sampleMystery, "ai");

  assert.match(prompt, /CHECKER TESTING/);
  assert.match(prompt, /Try the candidate coordinates or keywords you get in the checker yourself/i);
  assert.match(prompt, /Suggest and test useful next attempts/i);
  assert.doesNotMatch(prompt, /Do not test candidate coordinates or keywords in the checker yourself/i);
});

test("buildMysteryAiPrompt adapts first-attempt closing to checker mode when no attempts exist", () => {
  const emptyMystery: WebAiMystery = { ...sampleMystery, attempts: [] };
  const userPrompt = buildMysteryAiPrompt(emptyMystery, "user");
  const aiPrompt = buildMysteryAiPrompt(emptyMystery, "ai");

  assert.match(userPrompt, /Suggest useful first attempts for me to test in the checker/i);
  assert.match(aiPrompt, /test your best candidates in the checker if available/i);
});
