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

test("same-title souvenirs retain their own metadata when reordered", async () => {
  const a = { ...first, souvenir_guid: "a" };
  const b = { ...first, souvenir_guid: "b" };
  const data = JSON.stringify({
    souvenirs: [
      { ...a, pgc_group: "A" },
      { ...b, pgc_group: "B" },
    ],
  });
  const [next] = await refreshRules([{ ...rule, data }], async () => ({
    rows: { b, a },
  }));
  assert.deepEqual(
    JSON.parse(next.data).souvenirs.map(
      (s: { pgc_group: string }) => s.pgc_group,
    ),
    ["B", "A"],
  );
  await assert.rejects(
    refreshRules([{ ...rule, data }], async () => ({ rows: { a } })),
    /incomplete/,
  );
});

test("only verified empty lists may remove every bookmark", async () => {
  const input = [{ type: "COUNTRIES", bookmarkCodes: ["GCA"] }];
  await assert.rejects(
    refreshRules(input, async () => ({ rows: {} })),
    /Empty/,
  );
  const [next] = await refreshRules(input, async () => ({
    rows: {},
    verified: true,
  }));
  assert.deepEqual(next.bookmarkCodes, []);
});

test("title-only refresh keeps the GUID for a unique title and date and rejects ambiguity", async () => {
  const saved = { ...first, souvenir_guid: "a", pgc_group: "Special" };
  const input = (souvenirs: (typeof saved)[]) => [
    { ...rule, data: JSON.stringify({ souvenirs }) },
  ];
  const read = async () => ({ rows: { first } });
  const [next] = await refreshRules(input([saved]), read);
  assert.deepEqual(JSON.parse(next.data).souvenirs, [saved]);
  await assert.rejects(
    refreshRules(input([saved, { ...saved, souvenir_guid: "b" }]), read),
    /Ambiguous/,
  );
  await assert.rejects(
    refreshRules(input([{ ...saved, date_discovered: "2025-02-01" }]), read),
    /incomplete/,
  );
});
