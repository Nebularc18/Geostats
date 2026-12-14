import assert from "node:assert/strict";
import test from "node:test";
import { routeKml, routeLegs } from "./route-query.ts";

test("route legs share boundary vertices and preserve every detour", () => {
  const line = [
    [13, 55],
    [14, 58],
    [13, 61],
    [16, 64],
    [18, 67],
  ];
  const legs = routeLegs(line, 1500000);
  assert.deepEqual(legs, [line.slice(0, 3), line.slice(2)]);
  assert.deepEqual(routeLegs(line, 0), []);
  assert.deepEqual(
    routeLegs(
      [
        [13, 55],
        [14, NaN],
      ],
      10000,
    ),
    [],
  );
  assert.deepEqual(
    routeLegs(
      [
        [13, 55],
        [13, 65],
      ],
      1200000,
    ),
    [],
  );
});

test("KML keeps longitude first and escapes names", () => {
  const line = [
    [13, 55],
    [13.2, 55.25],
    [13, 56],
  ];
  assert.deepEqual(routeLegs(line, 800000), [line]);
  const kml = routeKml("A & B <C>", line);
  assert.match(kml, /A &amp; B &lt;C&gt;/);
  assert.ok(kml.includes("<coordinates>13,55 13.2,55.25 13,56</coordinates>"));
});
