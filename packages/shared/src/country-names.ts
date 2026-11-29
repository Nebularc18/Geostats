// Names used by Geocaching imports, Natural Earth, and the public map template.
// Only group names for the same place. Some dependencies have separate finds
// but no outline of their own in the map dataset.
const countryNameGroups = [
  ["Åland Islands", "Aland", "Åland"],
  ["Bahamas", "The Bahamas"],
  ["Bolivia", "Bolivia (Plurinational State of)"],
  ["Bonaire, Sint Eustatius and Saba", "Caribbean Netherlands"],
  ["Cabo Verde", "Cape Verde"],
  ["Congo", "Republic of the Congo"],
  ["Côte d'Ivoire", "Ivory Coast"],
  ["Curaçao", "Curacao"],
  ["Czechia", "Czech Republic"],
  ["Eswatini", "eSwatini", "Swaziland"],
  ["French Southern and Antarctic Territories", "French Southern and Antarctic Lands"],
  ["Guinea-Bissau", "Guinea Bissau"],
  ["Hong Kong", "Hong Kong S.A.R."],
  ["Iran", "Iran (Islamic Republic of)"],
  ["Macao", "Macao S.A.R", "Macau"],
  ["Micronesia", "Federated States of Micronesia"],
  ["Moldova", "Republic of Moldova"],
  ["North Korea", "Democratic People's Republic of Korea"],
  ["North Macedonia", "Macedonia"],
  ["Pitcairn", "Pitcairn Islands"],
  ["Russia", "Russian Federation"],
  ["Saint Barthélemy", "Saint Barthelemy"],
  ["São Tomé and Príncipe", "São Tomé and Principe", "Sao Tome and Principe"],
  ["Serbia", "Republic of Serbia"],
  ["South Georgia and the South Sandwich Islands", "South Georgia and the Islands"],
  ["South Korea", "Republic of Korea"],
  ["Svalbard and Jan Mayen Islands", "Svalbard and Jan Mayen"],
  ["Syria", "Syrian Arab Republic"],
  ["Tanzania", "United Republic of Tanzania"],
  ["Timor-Leste", "East Timor"],
  ["Türkiye", "Turkey"],
  ["United Arab Emirates", "UAE"],
  ["United Kingdom", "United Kingdom of Great Britain and Northern Ireland"],
  ["United States", "United States of America"],
  ["US Minor Outlying Islands", "United States Minor Outlying Islands"],
  ["US Virgin Islands", "United States Virgin Islands"],
  ["Vatican City State", "Vatican City", "Vatican"],
  ["Venezuela", "Venezuela (Bolivarian Republic of)"],
  ["Vietnam", "Viet Nam"],
  ["Wallis and Futuna Islands", "Wallis and Futuna"]
] as const;

function normalizeCountryName(name: string) {
  return name.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");
}

const countryKeysByName = new Map(
  countryNameGroups.flatMap((group) => {
    const key = normalizeCountryName(group[0]);
    return group.map((name) => [normalizeCountryName(name), key] as const);
  })
);

export function countryNameKey(name: string): string {
  const normalized = normalizeCountryName(name);
  return countryKeysByName.get(normalized) ?? normalized;
}

export function countryCodeOverride(name: string) {
  return countryCodeOverrides.get(countryNameKey(name));
}

// The world dataset can use missing or non-standard codes for these places.
const countryCodeOverrides = new Map([
  ["france", { alpha2: "FR", alpha3: "FRA" }],
  ["kosovo", { alpha2: "XK", alpha3: "XKX" }],
  ["norway", { alpha2: "NO", alpha3: "NOR" }],
  ["taiwan", { alpha2: "TW", alpha3: "TWN" }]
]);
