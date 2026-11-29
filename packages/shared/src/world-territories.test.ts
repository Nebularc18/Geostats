import assert from "node:assert/strict";
import test from "node:test";
import { splitWorldTerritories, worldTerritory } from "./world-territories";

function polygon(west: number, south: number, east: number, north: number) {
  return [[[west, south], [east, south], [east, north], [west, north], [west, south]]];
}

function feature(name: string, coordinates: number[][][][]) {
  return { properties: { name }, geometry: { type: "MultiPolygon", coordinates } };
}

test("moves Sark out of Guernsey and preserves both polygons", () => {
  const sark = polygon(-2.37808, 49.41157, -2.3544, 49.44685);
  const guernsey = polygon(-2.66, 49.4, -2.5, 49.5);
  const split = splitWorldTerritories([feature("Guernsey", [guernsey, sark])]);
  assert.deepEqual(split.map(({ properties }) => properties.name), ["Guernsey", "Sark"]);
  assert.equal(split[0]?.geometry.coordinates[0], guernsey);
  assert.equal(split[1]?.geometry.coordinates[0], sark);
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
