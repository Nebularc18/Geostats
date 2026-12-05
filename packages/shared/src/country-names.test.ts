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
    ["US Virgin Islands", "VI"],
    ["United States Virgin Islands", "VI"],
    ["US Minor Outlying Islands", "UM"],
    ["United States Minor Outlying Islands", "UM"],
    ["Wallis and Futuna Islands", "WF"],
    ["Wallis and Futuna", "WF"],
    ["Åland Islands", "AX"],
    ["Aland", "AX"],
    ["Bonaire, Sint Eustatius and Saba", "BQ"],
    ["Caribbean Netherlands", "BQ"],
    ["Curaçao", "CW"],
    ["Curacao", "CW"],
    ["French Southern and Antarctic Territories", "TF"],
    ["French Southern and Antarctic Lands", "TF"],
    ["Hong Kong", "HK"],
    ["Hong Kong S.A.R.", "HK"],
    ["Macao", "MO"],
    ["Macau", "MO"],
    ["Pitcairn", "PN"],
    ["Pitcairn Islands", "PN"],
    ["Saint Barthélemy", "BL"],
    ["Saint Barthelemy", "BL"],
    ["South Georgia and the South Sandwich Islands", "GS"],
    ["South Georgia and the Islands", "GS"],
    ["Svalbard and Jan Mayen Islands", "SJ"],
    ["Svalbard and Jan Mayen", "SJ"],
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
