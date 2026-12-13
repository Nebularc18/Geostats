import assert from "node:assert/strict";
import test from "node:test";
import { calculateHideStats, calculateStats, STATS_VERSION } from "./index";

test("calculateStats returns core buckets, milestones, and streaks", () => {
  const stats = calculateStats([
    {
      foundAt: "2024-01-01T10:00:00.000Z",
      cache: {
        gcCode: "GC1",
        name: "First",
        cacheType: "Traditional Cache",
        difficulty: 1.5,
        terrain: 2,
        size: "Regular",
        country: "Sweden",
        region: "Blekinge",
        county: "Karlskrona"
      }
    },
    {
      foundAt: "2024-01-02T10:00:00.000Z",
      isFtf: true,
      cache: {
        gcCode: "GC2",
        name: "Second",
        cacheType: "Mystery Cache",
        difficulty: 3,
        terrain: 2.5,
        size: "Micro",
        latitude: 56.1612,
        longitude: 15.5869,
        country: "Sweden",
        region: "Blekinge",
        county: "Ronneby"
      }
    }
  ]);

  assert.equal(stats.statsVersion, STATS_VERSION);
  assert.equal(stats.totalFinds, 2);
  assert.deepEqual(stats.findsByMonth, [{ key: "2024-01", count: 2 }]);
  assert.deepEqual(stats.findsByDay, [
    { key: "2024-01-01", count: 1 },
    { key: "2024-01-02", count: 1 }
  ]);
  assert.equal(stats.cacheTypes.length, 2);
  assert.equal(stats.ftfStats.total, 1);
  assert.equal(stats.ftfStats.first?.gcCode, "GC2");
  assert.equal(stats.ftfStats.first?.dateTime, "2024-01-02T10:00:00.000Z");
  assert.equal(stats.ftfStats.firstByLocation[0]?.dateTime, "2024-01-02T10:00:00.000Z");
  assert.deepEqual(stats.ftfStats.byYear, [{ key: "2024", count: 1 }]);
  assert.equal(stats.ftfStats.bestDay?.key, "2024-01-02");
  assert.equal(stats.ftfStats.byDifficulty.find((row) => row.key === "3.0")?.count, 1);
  assert.equal(stats.ftfStats.byDifficultyTerrain[0]?.terrain, 2.5);
  assert.equal(stats.ftfStats.firstByLocation[0]?.label, "Sweden / Blekinge / Ronneby");
  assert.equal(stats.difficultyTerrain.length, 2);
  assert.deepEqual(stats.countries, [{ key: "Sweden", count: 2 }]);
  assert.equal(stats.milestones[0]?.count, 1);
  assert.equal(stats.milestones.at(-1)?.count, 1);
  assert.equal(stats.milestoneStats.firstByCountry[0]?.label, "Sweden");
  assert.equal(stats.milestoneStats.firstByHomeCountryRegion[0]?.label, "Blekinge");
  assert.equal(stats.milestoneStats.firstByType.length, 2);
  assert.equal(stats.milestoneStats.firstBySize.length, 2);
  assert.equal(stats.milestoneStats.firstByDifficultyTerrain.length, 2);
  assert.equal(stats.streaks.longest, 2);
});

test("calculateStats uses Geocaching cache milestone ranks", () => {
  const finds = Array.from({ length: 222 }, (_, index) => ({
    foundAt: `2024-01-${String((index % 28) + 1).padStart(2, "0")}T10:00:00.000Z`,
    cache: {
      gcCode: `GC${index + 1}`,
      name: `Cache ${index + 1}`,
      cacheType: "Traditional Cache",
      difficulty: 1.5,
      terrain: 1.5,
      size: "Regular",
      country: "Sweden",
      region: "Blekinge",
      county: "Karlskrona"
    }
  }));

  const stats = calculateStats(finds);

  assert.deepEqual(
    stats.milestones.map((milestone) => milestone.count),
    [1, 5, 10, 25, 50, 75, 100, 200]
  );
});

test("calculateStats orders same-time finds by ordinal numbers in logs", () => {
  const finds = Array.from({ length: 300 }, (_, index) => {
    const ordinal = index + 3001;
    return {
      foundAt: "2026-07-15T00:00:00.000Z",
      logText: index % 2 === 0 ? `#${ordinal}\nTFTC` : `Fund ${ordinal}\nTFTC`,
      cache: {
        gcCode: `GC${ordinal}`,
        name: `Cache ${ordinal}`,
        cacheType: "Traditional Cache",
        difficulty: 1.5,
        terrain: 1.5,
        size: "Regular",
        country: "Sweden",
        region: "Blekinge",
        county: "Karlskrona"
      }
    };
  }).reverse();

  const stats = calculateStats(finds);

  assert.equal(stats.milestones.find((milestone) => milestone.count === 300)?.gcCode, "GC3300");
});

test("calculateStats orders same-time finds by explicit times when ordinals are unavailable", () => {
  const finds = Array.from({ length: 5 }, (_, index) => ({
    foundAt: "2026-07-15T00:00:00.000Z",
    logText: `Tid ${String(12 - index).padStart(2, "0")}:00\nTFTC`,
    cache: {
      gcCode: `GC${index + 1}`,
      name: `Cache ${index + 1}`,
      cacheType: "Traditional Cache",
      difficulty: 1.5,
      terrain: 1.5,
      size: "Regular",
      country: "Sweden",
      region: "Blekinge",
      county: "Karlskrona"
    }
  }));

  const stats = calculateStats(finds);

  assert.equal(stats.milestones.find((milestone) => milestone.count === 5)?.gcCode, "GC1");
});

test("calculateStats ignores incidental times in prose when finds have equal timestamps", () => {
  const finds = Array.from({ length: 5 }, (_, index) => ({
    foundAt: "2026-07-15T00:00:00.000Z",
    logText: `We stopped for coffee at ${String(14 - index).padStart(2, "0")}:22 before continuing.`,
    cache: {
      gcCode: `GC${index + 1}`,
      name: `Cache ${index + 1}`,
      cacheType: "Traditional Cache",
      difficulty: 1.5,
      terrain: 1.5,
      size: "Regular",
      country: "Sweden",
      region: "Blekinge",
      county: "Karlskrona"
    }
  }));

  const stats = calculateStats(finds);

  assert.equal(stats.milestones.find((milestone) => milestone.count === 5)?.gcCode, "GC5");
});

test("calculateStats preserves import order when only some tied logs have sequence hints", () => {
  const finds = Array.from({ length: 5 }, (_, index) => ({
    foundAt: "2026-07-15T00:00:00.000Z",
    logText: index === 0 ? "Fund 9999" : "TFTC",
    cache: {
      gcCode: `GC${index + 1}`,
      name: `Cache ${index + 1}`,
      cacheType: "Traditional Cache",
      difficulty: 1.5,
      terrain: 1.5,
      size: "Regular",
      country: "Sweden",
      region: "Blekinge",
      county: "Karlskrona"
    }
  }));

  const stats = calculateStats(finds);

  assert.equal(stats.milestones.find((milestone) => milestone.count === 5)?.gcCode, "GC5");
});

test("calculateStats reorders numbered tied logs without guessing positions for unnumbered logs", () => {
  const logTexts = ["Fund 3002", "TFTC", "#3001", "TFTC", "TFTC"];
  const finds = logTexts.map((logText, index) => ({
    foundAt: "2026-07-15T00:00:00.000Z",
    logText,
    cache: {
      gcCode: `GC${index + 1}`,
      name: `Cache ${index + 1}`,
      cacheType: "Traditional Cache",
      difficulty: 1.5,
      terrain: 1.5,
      size: "Regular",
      country: "Sweden",
      region: "Blekinge",
      county: "Karlskrona"
    }
  }));

  const stats = calculateStats(finds);

  assert.equal(stats.milestoneStats.firstByType[0]?.gcCode, "GC3");
  assert.equal(stats.milestones.find((milestone) => milestone.count === 5)?.gcCode, "GC5");
});

test("calculateHideStats derives owner-side log and date buckets", () => {
  const stats = calculateHideStats([
    {
      placedAt: "2026-05-01T00:00:00.000Z",
      receivedLogCount: 0,
      receivedLogsRaw: {
        "groundspeak:cache": {
          "groundspeak:logs": {
            "groundspeak:log": [
              {
                "groundspeak:date": "2026-05-03T19:00:00Z",
                "groundspeak:type": "Found it",
                "groundspeak:finder": "FinderOne",
                "geostats:finder_country": "Sweden",
                "groundspeak:text": "Nice hide"
              },
              {
                "groundspeak:date": "2026-05-04T19:00:00Z",
                "groundspeak:type": "Publish Listing",
                "groundspeak:finder": "Reviewer"
              },
              {
                "groundspeak:date": "2026-05-05T19:00:00Z",
                "groundspeak:type": "Didn't find it",
                "groundspeak:finder": "FinderTwo",
                "groundspeak:text": "Could not locate it"
              },
              {
                "groundspeak:date": "2026-05-06T19:00:00Z",
                "groundspeak:type": "Write note",
                "groundspeak:finder": "FinderOne"
              }
            ]
          }
        }
      },
      cache: {
        gcCode: "GCHIDE1",
        name: "First hide",
        cacheType: "Traditional Cache",
        difficulty: 1.5,
        terrain: 1.5,
        size: "Small",
        latitude: 56.1,
        longitude: 15.1,
        country: "Sweden",
        region: "Blekinge",
        county: "Karlskrona"
      }
    }
  ]);

  assert.equal(stats.totalHides, 1);
  assert.equal(stats.totalReceivedLogs, 3);
  assert.equal(stats.totalUniqueFinders, 2);
  assert.deepEqual(stats.receivedLogsByMonth, [{ key: "2026-05", count: 3 }]);
  assert.deepEqual(stats.placedHiddenDateMatrix, [{ key: "05-01", count: 1 }]);
  assert.deepEqual(stats.receivedFoundDateMatrix, [
    { key: "05-03", count: 1 },
    { key: "05-05", count: 1 },
    { key: "05-06", count: 1 }
  ]);
  assert.equal(stats.logsReceived[0]?.gcCode, "GCHIDE1");
  assert.equal(stats.finderBuckets[0]?.key, "FinderOne");
  assert.deepEqual(stats.finderCountryBuckets, [
    { key: "Unknown", count: 2, percent: 66.66666666666666 },
    { key: "Sweden", count: 1, percent: 33.33333333333333 }
  ]);
  assert.deepEqual(stats.receivedLogsByType, [
    { key: "Didn't find it", count: 1, percent: 33.33333333333333 },
    { key: "Found it", count: 1, percent: 33.33333333333333 },
    { key: "Write note", count: 1, percent: 33.33333333333333 }
  ]);
  assert.deepEqual(
    stats.recentReceivedLogs.map((log) => [log.date, log.type, log.finder]),
    [
      ["2026-05-06", "Write note", "FinderOne"],
      ["2026-05-05", "Didn't find it", "FinderTwo"],
      ["2026-05-03", "Found it", "FinderOne"]
    ]
  );
});

test("chart and milestone days use the saved date across UTC month boundaries", () => {
  const stats = calculateStats([{
    foundAt: "2026-02-28T23:00:00Z", foundDate: "2026-03-01",
    cache: { gcCode: "GC1", name: "Midnight", cacheType: null, difficulty: null, terrain: null,
      size: null, country: null, region: null, county: null }
  }]);
  assert.equal(stats.findsByMonth[0]?.key, "2026-03");
  assert.equal(stats.milestones[0]?.date, "2026-03-01");
});
