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

const UNKNOWN_COUNTRY_NAMES = new Set(["", "none", "unknown", "not chosen"]);

// Historic, exceptional, or macro region codes that collide with current ISO 3166-1 alpha-2 names in Intl.DisplayNames.
const IGNORED_INTL_REGION_CODES = new Set([
  "AC", "AN", "BU", "CP", "CQ", "CS", "DD", "DG", "DY", "EA", "EU", "EZ",
  "FX", "HV", "IC", "NH", "NT", "QO", "RH", "SU", "TA", "TP", "UK", "UN",
  "XA", "XB", "YD", "YU", "ZR", "ZZ"
]);

const EXPLICIT_ALPHA2_BY_KEY = new Map<string, string>([
  ["aland islands", "AX"],
  ["antigua and barbuda", "AG"],
  ["bonaire, sint eustatius and saba", "BQ"],
  ["bosnia and herzegovina", "BA"],
  ["brunei", "BN"],
  ["brunei darussalam", "BN"],
  ["burma", "MM"],
  ["cabo verde", "CV"],
  ["congo", "CG"],
  ["congo - brazzaville", "CG"],
  ["congo - kinshasa", "CD"],
  ["congo, democratic republic of the", "CD"],
  ["congo, republic of the", "CG"],
  ["cote d'ivoire", "CI"],
  ["curacao", "CW"],
  ["czechia", "CZ"],
  ["democratic republic of the congo", "CD"],
  ["dr congo", "CD"],
  ["eswatini", "SZ"],
  ["french southern and antarctic territories", "TF"],
  ["holy see", "VA"],
  ["hong kong", "HK"],
  ["laos", "LA"],
  ["lao people's democratic republic", "LA"],
  ["macao", "MO"],
  ["micronesia", "FM"],
  ["myanmar", "MM"],
  ["north korea", "KP"],
  ["north macedonia", "MK"],
  ["palestine", "PS"],
  ["palestinian territories", "PS"],
  ["pitcairn", "PN"],
  ["russia", "RU"],
  ["saint barthelemy", "BL"],
  ["saint kitts and nevis", "KN"],
  ["saint lucia", "LC"],
  ["saint vincent and the grenadines", "VC"],
  ["sao tome and principe", "ST"],
  ["south georgia and the south sandwich islands", "GS"],
  ["south korea", "KR"],
  ["state of palestine", "PS"],
  ["svalbard and jan mayen islands", "SJ"],
  ["syria", "SY"],
  ["tanzania", "TZ"],
  ["timor-leste", "TL"],
  ["trinidad and tobago", "TT"],
  ["turkiye", "TR"],
  ["uk", "GB"],
  ["united kingdom", "GB"],
  ["united states", "US"],
  ["us minor outlying islands", "UM"],
  ["us virgin islands", "VI"],
  ["usa", "US"],
  ["vatican city state", "VA"],
  ["vietnam", "VN"],
  ["wallis and futuna islands", "WF"]
]);

let cachedAlpha2ByKey: Map<string, string> | null = null;
let cachedValidAlpha2Codes: Set<string> | null = null;

function expandIntlAliases(normalized: string): string[] {
  const variants = new Set([normalized]);
  if (normalized.includes(" & ")) {
    variants.add(countryNameKey(normalized.replace(/ & /g, " and ")));
  }
  for (const variant of [...variants]) {
    if (variant.startsWith("st. ")) {
      variants.add(countryNameKey(`saint ${variant.slice(4)}`));
    }
    if (variant.startsWith("u.s. ")) {
      variants.add(countryNameKey(`us ${variant.slice(5)}`));
    }
  }
  return [...variants];
}

function buildAlpha2Index(): { byKey: Map<string, string>; validCodes: Set<string> } {
  if (cachedAlpha2ByKey && cachedValidAlpha2Codes) {
    return { byKey: cachedAlpha2ByKey, validCodes: cachedValidAlpha2Codes };
  }

  const byKey = new Map<string, string>();
  const validCodes = new Set<string>();
  const displayNames = new Intl.DisplayNames(["en"], { type: "region" });

  for (let first = 65; first <= 90; first += 1) {
    for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second);
      if (IGNORED_INTL_REGION_CODES.has(code)) {
        continue;
      }
      const label = displayNames.of(code);
      if (!label || label === code || /^unknown region$/i.test(label)) {
        continue;
      }
      validCodes.add(code);
      for (const variant of expandIntlAliases(countryNameKey(label))) {
        if (!byKey.has(variant)) {
          byKey.set(variant, code);
        }
      }
    }
  }

  for (const [key, override] of countryCodeOverrides) {
    validCodes.add(override.alpha2);
    byKey.set(key, override.alpha2);
  }
  for (const [key, code] of EXPLICIT_ALPHA2_BY_KEY) {
    validCodes.add(code);
    byKey.set(countryNameKey(key), code);
  }

  cachedAlpha2ByKey = byKey;
  cachedValidAlpha2Codes = validCodes;
  return { byKey, validCodes };
}

/**
 * Resolve a Geocaching/display country name (or 2-letter ISO code) to an
 * uppercase ISO 3166-1 alpha-2 code without network lookups.
 */
export function resolveCountryAlpha2(countryName: string | null | undefined): string | null {
  const trimmed = (countryName ?? "").trim();
  if (!trimmed || UNKNOWN_COUNTRY_NAMES.has(trimmed.toLowerCase())) {
    return null;
  }

  const { byKey, validCodes } = buildAlpha2Index();
  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper) && validCodes.has(upper)) {
    return upper;
  }

  const key = countryNameKey(trimmed);
  return byKey.get(key) ?? null;
}
