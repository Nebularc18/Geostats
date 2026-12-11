import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MYSTERY_AI_CHECKER_MODE,
  mysteryAiCheckerInstruction,
  normalizeMysteryAiCheckerMode
} from "./mystery-ai-prompt";

test("normalizes checker mode values with user as the safe default", () => {
  assert.equal(DEFAULT_MYSTERY_AI_CHECKER_MODE, "user");
  assert.equal(normalizeMysteryAiCheckerMode("ai"), "ai");
  assert.equal(normalizeMysteryAiCheckerMode("user"), "user");
  assert.equal(normalizeMysteryAiCheckerMode(""), "user");
  assert.equal(normalizeMysteryAiCheckerMode("other"), "user");
  assert.equal(normalizeMysteryAiCheckerMode(null), "user");
});

test("builds distinct checker testing instructions for user and ai modes", () => {
  const userInstruction = mysteryAiCheckerInstruction("user");
  const aiInstruction = mysteryAiCheckerInstruction("ai");

  assert.match(userInstruction, /^CHECKER TESTING\n/);
  assert.match(userInstruction, /Do not test candidate coordinates or keywords in the checker yourself/i);
  assert.match(userInstruction, /so I can try them in the checker myself/i);

  assert.match(aiInstruction, /^CHECKER TESTING\n/);
  assert.match(aiInstruction, /Try the candidate coordinates or keywords you get in the checker yourself/i);
  assert.match(aiInstruction, /report the checker result/i);
  assert.notEqual(userInstruction, aiInstruction);
});
