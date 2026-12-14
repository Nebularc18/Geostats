import test from "node:test";
import assert from "node:assert/strict";
import { inside, estimate, suggest } from "./outing.ts";
import { issues, calendarDays, summary, redeemed } from "./history.ts";
import { calculate, decodeBytes } from "./puzzle.ts";
const origin = { latitude: 56, longitude: 15 };
const stop = {
  ...origin,
  id: "1",
  name: "One",
  gcCode: "GC1",
  cacheType: "Traditional Cache",
  source: "imported",
  distanceKm: 0,
  found: false,
  fillsGaps: ["a"],
  foundDate: "2024-02-29",
  foundAt: "2024-02-28T23:15:00Z",
};
const budget = { minutes: 10, walk: 5, search: 5, km: 50, type: "" };
test("prefer unique progress, exclude finds and respect the full route budget", () => {
  const second = { ...stop, id: "2", fillsGaps: ["a", "b"] };
  assert.deepEqual(suggest({ origin }, [stop, second, { ...second, id: "3", found: true }], budget), [second]);
  assert.deepEqual(suggest({ origin }, [stop], { ...budget, type: "Multi" }), []);
  assert.deepEqual(suggest({ origin, route: { distanceMeters: 51000, durationSeconds: 120 } }, [stop], budget), []);
  assert.equal(estimate({ origin }, [stop, second], budget).gaps.size, 2);
  assert.equal(estimate({ origin }, [{ ...stop, longitude: 15.1 }], budget).km > 15, true);
});
test("calendar and DNF use imported local days and keep leap day", () => {
  assert.equal(calendarDays.length, 366);
  assert.ok(calendarDays.includes("02-29"));
  assert.equal(redeemed([stop], "GC1", "2024-02-29"), stop);
  assert.equal(redeemed([stop], "GC1", "2024-03-01"), undefined);
  assert.equal(summary([stop, stop, { ...stop, foundDate: "2024-03-01" }]).longest, 2);
  assert.ok(issues([stop, stop], "2024-03-01")[1]?.flags.includes("Repeat on same day"));
});
test("drawn area uses longitude then latitude", () => {
  assert.equal(
    inside(origin, [
      [14, 55],
      [17, 55],
      [17, 57],
      [14, 57],
    ]),
    true,
  );
  assert.equal(
    inside(origin, [
      [15, 1],
      [16, 2],
      [13, 3],
    ]),
    false,
  );
});
test("puzzles support arithmetic precedence and complete bytes only", () => {
  assert.equal(calculate("2*(3+4)-6/2"), 11);
  for (const s of ["2+", "alert(1)", "1/0", "(3"]) assert.equal(calculate(s), null);
  assert.equal(decodeBytes("47 43", 16), "GC");
  assert.equal(decodeBytes("01000111", 2), "G");
  assert.equal(decodeBytes("01", 2), "Enter complete bytes");
});
import { progress, awards, earnedBadgeLevels, currentStreak } from "./progress.ts";
test("recap milestones count only new achievements", () => {
  const before = progress([stop]);
  assert.deepEqual(awards(before, { ...before, dt: 25, months: 36 }), ["Matrix · 25", "Jasmer · 36"]);
  assert.deepEqual(awards(before, before), []);
  const badges = earnedBadgeLevels(before, { ...before, dt: 35, months: 144, days: 109 });
  assert.deepEqual(badges.map(({ name, levels }) => [name, levels]), [
    ["Matrix", [25, 35]], ["Jasmer", [36, 72, 144]], ["Calendar", [90]],
  ]);
  assert.equal(currentStreak([stop], "2024-03-01"), 1);
  assert.equal(currentStreak([stop], "2024-03-02"), 0);
});
test("locked stops consume the budget first even outside the preferred type", () => {
  const other = { ...stop, id: "2", cacheType: "Multi" };
  const trip = { origin, route: { distanceMeters: 100, durationSeconds: 0 } };
  assert.deepEqual(suggest(trip, [other, stop], { ...budget, type: "Multi" }, [stop]), [stop]);
  assert.deepEqual(suggest(trip, [other, stop], { ...budget, minutes: 20 }, [stop]), [other, stop]);
});
