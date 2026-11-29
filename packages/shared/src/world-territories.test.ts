import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { splitWorldTerritories, worldTerritory } from "./world-territories";

function polygon(west: number, south: number, east: number, north: number) {
  return [[[west, south], [east, south], [east, north], [west, north], [west, south]]];
}

function feature(name: string, coordinates: number[][][][]) {
  return { properties: { name }, geometry: { type: "MultiPolygon", coordinates } };
}

test("splits every territory in the pinned world file and keeps each source polygon once", () => {
  // From WORLD_COUNTRY_GEOJSON_URL. Each entry retains the original west,
  // south, east, and north vertices of one exterior ring at full precision.
  const ringsByParent: Record<string, number[][][]> = JSON.parse(readFileSync(
    join(__dirname, "../src/fixtures/world-territory-rings.json"), "utf8"
  ));
  const expectedCounts = {
    France: { France: 10, "French Guiana": 1, Guadeloupe: 6, Martinique: 1, Mayotte: 2, Réunion: 1 },
    Guernsey: { Guernsey: 3, Sark: 1 },
    "Indian Ocean Territories": { "Christmas Island": 1, "Cocos (Keeling) Islands": 2 },
    Netherlands: { Netherlands: 9, "Bonaire, Sint Eustatius and Saba": 3 },
    "New Zealand": { "New Zealand": 24, Tokelau: 2 },
    Norway: { Norway: 96, "Bouvet Island": 1, "Svalbard and Jan Mayen Islands": 23 }
  };
  assert.deepEqual(Object.keys(ringsByParent).sort(), Object.keys(expectedCounts).sort());

  for (const [parent, counts] of Object.entries(expectedCounts)) {
    const original = ringsByParent[parent]!.map((ring) => [[...ring, ring[0]!]]);
    const split = splitWorldTerritories([feature(parent, original)]);
    assert.equal(split.length, Object.keys(counts).length, parent);
    assert.deepEqual(Object.fromEntries(split.map(({ properties, geometry }) =>
      [properties.name, geometry.coordinates.length]
    )), counts, parent);

    const polygons = split.flatMap(({ geometry }) => geometry.coordinates);
    assert.equal(polygons.length, original.length, parent);
    const retained = new Set(polygons);
    assert.equal(retained.size, original.length, parent);
    assert.ok(original.every((polygon) => retained.has(polygon)), parent);
  }
});

test("does not assign a flag code to Sark", () => {
  assert.equal(worldTerritory("Sark")?.alpha2, null);
});

test("keeps the source feature when any expected island is missing", () => {
  const incomplete = feature("Indian Ocean Territories", [
    polygon(105.5818, -10.56601, 105.71469, -10.43084)
  ]);
  assert.deepEqual(splitWorldTerritories([incomplete]), [incomplete]);
});

test("resolves territory aliases to the same continent and ISO code", () => {
  assert.equal(worldTerritory("Caribbean Netherlands")?.alpha3, "BES");
  assert.equal(worldTerritory("Svalbard and Jan Mayen")?.continent, "Europe");
  assert.equal(worldTerritory("reunion")?.continent, "Africa");
});
