import assert from "node:assert/strict";
import test from "node:test";
import { resolveCountryAlpha2 } from "./country-names";

test("resolves standard and Geocaching country names to uppercase ISO alpha-2 codes", () => {
  const cases: Array<[string, string]> = [
    ["Sweden", "SE"],
    ["Norway", "NO"],
    ["France", "FR"],
    ["Germany", "DE"],
    ["United Kingdom", "GB"],
    ["United States", "US"],
    ["United States of America", "US"],
    ["Czech Republic", "CZ"],
    ["Czechia", "CZ"],
    ["Turkey", "TR"],
    ["Türkiye", "TR"],
    ["Vatican City State", "VA"],
    ["Vatican City", "VA"],
    ["Holy See", "VA"],
    ["Palestine", "PS"],
    ["State of Palestine", "PS"],
    ["Antarctica", "AQ"],
    ["Côte d'Ivoire", "CI"],
    ["Ivory Coast", "CI"],
    ["Eswatini", "SZ"],
    ["Swaziland", "SZ"],
    ["North Macedonia", "MK"],
    ["Macedonia", "MK"],
    ["South Korea", "KR"],
    ["North Korea", "KP"],
    ["Republic of the Congo", "CG"],
    ["DR Congo", "CD"],
    ["Democratic Republic of the Congo", "CD"],
    ["Myanmar", "MM"],
    ["Burma", "MM"],
    ["Antigua and Barbuda", "AG"],
    ["Bosnia and Herzegovina", "BA"],
    ["Saint Kitts and Nevis", "KN"],
    ["Saint Lucia", "LC"],
    ["Saint Vincent and the Grenadines", "VC"],
    ["São Tomé and Príncipe", "ST"],
    ["Trinidad and Tobago", "TT"],
    ["Timor-Leste", "TL"],
    ["East Timor", "TL"],
    ["Benin", "BJ"],
    ["Burkina Faso", "BF"],
    ["Russia", "RU"],
    ["Russian Federation", "RU"],
    ["Serbia", "RS"],
    ["se", "SE"],
    ["DE", "DE"]
  ];

  for (const [input, expected] of cases) {
    assert.equal(resolveCountryAlpha2(input), expected, `Expected ${input} -> ${expected}`);
  }
});

test("returns null for empty, unknown, or invalid country values", () => {
  assert.equal(resolveCountryAlpha2(null), null);
  assert.equal(resolveCountryAlpha2(undefined), null);
  assert.equal(resolveCountryAlpha2(""), null);
  assert.equal(resolveCountryAlpha2("   "), null);
  assert.equal(resolveCountryAlpha2("None"), null);
  assert.equal(resolveCountryAlpha2("Unknown"), null);
  assert.equal(resolveCountryAlpha2("Not chosen"), null);
  assert.equal(resolveCountryAlpha2("Atlantis"), null);
  assert.equal(resolveCountryAlpha2("ZZ"), null);
});
