export type MysteryAiCheckerMode = "user" | "ai";

export const DEFAULT_MYSTERY_AI_CHECKER_MODE: MysteryAiCheckerMode = "user";

export const MYSTERY_AI_CHECKER_MODE_OPTIONS: ReadonlyArray<{
  value: MysteryAiCheckerMode;
  label: string;
}> = [
  { value: "user", label: "I'll test in checker" },
  { value: "ai", label: "Let AI test in checker" }
];

export function normalizeMysteryAiCheckerMode(value: unknown): MysteryAiCheckerMode {
  return value === "ai" ? "ai" : "user";
}

export function mysteryAiCheckerInstruction(mode: MysteryAiCheckerMode): string {
  if (mode === "ai") {
    return "CHECKER TESTING\nTry the candidate coordinates or keywords you get in the checker yourself if you have access to it, and report the checker result (including any revealed final coordinates or feedback). If the checker requires sign-in, a CAPTCHA, or manual interaction, give me the candidates to test instead.";
  }
  return "CHECKER TESTING\nDo not test candidate coordinates or keywords in the checker yourself. Give me the candidate coordinates or answers with your reasoning so I can try them in the checker myself and report back.";
}
