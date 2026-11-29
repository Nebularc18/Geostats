import assert from "node:assert/strict";
import test from "node:test";

import {
  COUNTRY_GEOJSON_URL,
  GEOBOUNDARIES_BASE_URL,
  boundaryConfigForLevel,
  countryFlagCodeFromProperties,
  loadCountryFlagCode
} from "./scratch-boundary-config.ts";

test("corrects every country with a missing or non-standard flag code", () => {
  assert.equal(countryFlagCodeFromProperties("France", { "ISO3166-1-Alpha-2": "-99" }), "fr");
  assert.equal(countryFlagCodeFromProperties("Kosovo", { "ISO3166-1-Alpha-2": "-99" }), "xk");
  assert.equal(countryFlagCodeFromProperties(" norway ", { "ISO3166-1-Alpha-2": "-99" }), "no");
  assert.equal(countryFlagCodeFromProperties("Taiwan", { "ISO3166-1-Alpha-2": "CN-TW" }), "tw");
});

test("accepts standard ISO alpha-2 codes and rejects invalid flag paths", () => {
  assert.equal(countryFlagCodeFromProperties("Sweden", { "ISO3166-1-Alpha-2": "SE" }), "se");
  assert.equal(countryFlagCodeFromProperties("Unmapped territory", { "ISO3166-1-Alpha-2": "-99" }), null);
  assert.equal(countryFlagCodeFromProperties("Missing code", {}), null);
});

test("resolves imported country names to province boundaries and flags", async (t) => {
  const countries = [
    { imported: "Türkiye", boundary: "Turkey", alpha2: "TR", alpha3: "TUR" },
    { imported: "Côte d’Ivoire", boundary: "Ivory Coast", alpha2: "CI", alpha3: "CIV" },
    { imported: "Timor-Leste", boundary: "East Timor", alpha2: "TL", alpha3: "TLS" },
    { imported: "Åland Islands", boundary: "Aland", alpha2: "AX", alpha3: "ALA" },
    { imported: "Congo", boundary: "Republic of the Congo", alpha2: "CG", alpha3: "COG" },
    { imported: "Democratic Republic of the Congo", boundary: "Democratic Republic of the Congo", alpha2: "CD", alpha3: "COD" }
  ];
  const provinceUrl = (code: string) => `${GEOBOUNDARIES_BASE_URL}/${code}/ADM1/geoBoundaries-${code}-ADM1_simplified.geojson`;
  t.mock.method(globalThis, "fetch", async (url: string, options?: RequestInit) => {
    if (url === COUNTRY_GEOJSON_URL) {
      return Response.json({
        type: "FeatureCollection",
        features: countries.map(({ boundary, alpha2, alpha3 }) => ({
          properties: { name: boundary, "ISO3166-1-Alpha-2": alpha2, "ISO3166-1-Alpha-3": alpha3 }
        }))
      });
    }

    assert.equal(options?.method, "HEAD");
    if (url === provinceUrl("GUF")) return new Response(null, { status: 404 });
    assert.ok(countries.some(({ alpha3 }) => url === provinceUrl(alpha3)));
    return new Response(null);
  });

  for (const { imported, boundary, alpha2, alpha3 } of countries) {
    for (const name of new Set([imported, boundary])) {
      const config = await boundaryConfigForLevel("regions", name);
      assert.equal(config.isDetail, true);
      assert.equal(config.url, provinceUrl(alpha3));
      assert.equal(await loadCountryFlagCode(name), alpha2.toLowerCase());
    }
  }
  assert.equal((await boundaryConfigForLevel("regions", "French Guiana")).isDetail, false);
  assert.equal(await loadCountryFlagCode("French Guiana"), "gf");
  assert.equal(await loadCountryFlagCode("Sark"), null);
});
