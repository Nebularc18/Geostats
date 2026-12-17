import test from "node:test";
import assert from "node:assert/strict";
import { refreshRules, sources, type Batch } from "./checker-refresh.ts";

const first = { title: "First", date_discovered: "2025-01-01" };
const base = {
  souvenirs: [{ ...first, pgc_group: "Special" }],
  bookmarks: { BMABC: ["GCA"] },
};
const rule = {
  type: "PROJECT_GC_SCRIPT",
  script: "custom",
  config: "{}",
  data: JSON.stringify(base),
};

test("refresh preserves metadata and refreshes each source without changing the saved rule", async () => {
  const [next] = await refreshRules([rule], async (target): Promise<Batch> => {
    if (target.kind === "souvenirs")
      return {
        rows: {
          first,
          second: { title: "Second", date_discovered: "2025-02-01" },
        },
      };
    assert.equal(target.value, "BMABC");
    return { rows: { GCA: { gccode: "GCA" }, GCB: { gccode: "GCB" } } };
  });
  const result = JSON.parse(next.data);
  assert.equal(result.souvenirs[0].pgc_group, "Special");
  assert.equal(result.souvenirs.length, 2);
  assert.deepEqual(result.bookmarks.BMABC, ["GCA", "GCB"]);
  assert.deepEqual(JSON.parse(rule.data), base);
});

test("incomplete or conflicting captures leave all previous data intact", async () => {
  await assert.rejects(
    refreshRules([rule], async () => ({ rows: {} })),
    /Empty/,
  );
  await assert.rejects(
    refreshRules([rule], async () => ({
      rows: { first: { ...first, date_discovered: "2024-01-01" } },
    })),
    /differs/,
  );
  await assert.rejects(
    refreshRules(
      [rule],
      async (target): Promise<Batch> =>
        target.kind === "souvenirs"
          ? { rows: { first } }
          : { rows: { GCB: { gccode: "GCB" } } },
    ),
    /missing/,
  );
  assert.deepEqual(JSON.parse(rule.data), base);
});

test("a verified list can remove obsolete exclusions and a full ranking is never replaced", async () => {
  const [next] = await refreshRules(
    [{ type: "COUNTRIES", bookmarkCodes: ["GCA", "GCB"] }],
    async (target): Promise<Batch> => {
      assert.equal(target.value, "BMAFMJR");
      return { verified: true, rows: { GCA: { gccode: "GCA" } } };
    },
  );
  assert.deepEqual(next.bookmarkCodes, ["GCA"]);
  assert.deepEqual(
    sources({
      ...rule,
      data: JSON.stringify({ ranking: {}, extremes: { country: "Sweden" } }),
    }),
    [],
  );
  const extremes = {
    ...rule,
    data: JSON.stringify({ extremes: { country: "Sweden" } }),
  };
  await assert.rejects(
    refreshRules([extremes], async () => ({
      rows: { highest: { gccode: "GCA" } },
    })),
    /extremes/,
  );
});
