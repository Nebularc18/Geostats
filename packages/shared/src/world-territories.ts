import { countryNameKey } from "./country-names";

export const WORLD_COUNTRY_GEOJSON_URL =
  "https://raw.githubusercontent.com/datasets/geo-countries/185beb1137f6e9f5d916c91916f0159c20fbab30/data/countries.geojson";

type Territory = {
  name: string;
  parent: string;
  continent: string;
  alpha2: string | null;
  alpha3: string | null;
  polygons: string[];
};

// Exterior ring bounds in the pinned world file, scaled by 100,000 and rounded.
// Polygons were matched to Natural Earth 5.1.2 Admin 0 map subunits:
// https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_0_map_subunits.geojson
const territories: Territory[] = [
  {
    name: "Bonaire, Sint Eustatius and Saba", parent: "Netherlands", continent: "South America",
    alpha2: "BQ", alpha3: "BES",
    polygons: [
      "-6841739,1202204,-6819001,1231021",
      "-6299714,1746457,-6294506,1752562",
      "-6325133,1761469,-6322370,1764692",
    ]
  },
  {
    name: "Bouvet Island", parent: "Norway", continent: "Antarctica",
    alpha2: "BV", alpha3: "BVT",
    polygons: [
      "334555,-5446250,348666,-5438014",
    ]
  },
  {
    name: "Christmas Island", parent: "Indian Ocean Territories", continent: "Asia",
    alpha2: "CX", alpha3: "CXR",
    polygons: [
      "10558180,-1056601,10571469,-1043084",
    ]
  },
  {
    name: "Cocos (Keeling) Islands", parent: "Indian Ocean Territories", continent: "Asia",
    alpha2: "CC", alpha3: "CCK",
    polygons: [
      "9682154,-1219769,9686940,-1212656",
      "9688852,-1219996,9692107,-1216180",
    ]
  },
  {
    name: "French Guiana", parent: "France", continent: "South America",
    alpha2: "GF", alpha3: "GUF",
    polygons: [
      "-5461529,211067,-5164904,574477",
    ]
  },
  {
    name: "Guadeloupe", parent: "France", continent: "North America",
    alpha2: "GP", alpha3: "GLP",
    polygons: [
      "-6133202,1587377,-6119400,1600926",
      "-6109162,1630223,-6098925,1635399",
      "-6179784,1594916,-6154796,1636530",
      "-6154833,1620234,-6116356,1651309",
      "-6163834,1584699,-6161608,1587124",
      "-6159569,1585839,-6156501,1588337",
    ]
  },
  {
    name: "Martinique", parent: "France", continent: "North America",
    alpha2: "MQ", alpha3: "MTQ",
    polygons: [
      "-6122883,1440811,-6081041,1487690",
    ]
  },
  {
    name: "Mayotte", parent: "France", continent: "Africa",
    alpha2: "YT", alpha3: "MYT",
    polygons: [
      "4526222,-1280486,4529086,-1274342",
      "4504249,-1298919,4522495,-1264723",
    ]
  },
  {
    name: "Réunion", parent: "France", continent: "Africa",
    alpha2: "RE", alpha3: "REU",
    polygons: [
      "5522543,-2137078,5585450,-2086142",
    ]
  },
  {
    name: "Sark", parent: "Guernsey", continent: "Europe",
    alpha2: null, alpha3: null,
    polygons: [
      "-237808,4941157,-235440,4944685",
    ]
  },
  {
    name: "Svalbard and Jan Mayen Islands", parent: "Norway", continent: "Europe",
    alpha2: "SJ", alpha3: "SJM",
    polygons: [
      "1878981,7434736,1929737,7452729",
      "2494337,7643647,2558082,7671430",
      "2083180,7723728,2442477,7825629",
      "2015358,7819033,2227125,7862775",
      "2639633,7862645,2702076,7881558",
      "1048439,7819921,1216285,7890913",
      "2784197,7882197,2970704,7896699",
      "3006959,7896674,3033709,7900800",
      "2004420,7899470,2083180,7913166",
      "1962648,7933515,2017799,7940778",
      "1071095,7965054,1107399,7972736",
      "1064576,7973139,1101197,7978246",
      "1067677,7656684,2155193,8006737",
      "3147706,8007270,3364039,8024811",
      "1811883,8023884,1875563,8036420",
      "2412843,8038337,2438160,8045905",
      "2397755,8046955,2429225,8051236",
      "1778297,7918887,2723911,8051728",
      "1985222,8048835,2013356,8054247",
      "2049610,8062491,2079152,8066584",
      "2102426,8065620,2136695,8071125",
      "2051783,8068012,2100318,8077009",
      "-911742,7080671,-793847,7118036",
    ]
  },
  {
    name: "Tokelau", parent: "New Zealand", continent: "Oceania",
    alpha2: "TK", alpha3: "TKL",
    polygons: [
      "-17120580,-936175,-17118566,-933099",
      "-17250255,-858652,-17247936,-854323",
    ]
  },
];

const territoriesByName = new Map(territories.map((territory) => [countryNameKey(territory.name), territory]));
const territoriesByParent = new Map<string, Territory[]>();
for (const territory of territories) {
  const family = territoriesByParent.get(territory.parent) ?? [];
  family.push(territory);
  territoriesByParent.set(territory.parent, family);
}

export function worldTerritory(name: string) {
  return territoriesByName.get(countryNameKey(name));
}

type Polygon = number[][][];
type WorldFeature = {
  properties?: Record<string, unknown> | null;
  geometry: { type: string };
};

function polygonKey([exterior]: Polygon) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [longitude, latitude] of exterior ?? []) {
    west = Math.min(west, longitude!);
    south = Math.min(south, latitude!);
    east = Math.max(east, longitude!);
    north = Math.max(north, latitude!);
  }
  return [west, south, east, north].map((coordinate) => Math.round(coordinate * 100_000)).join(",");
}

export function splitWorldTerritories<T extends WorldFeature>(features: T[]): T[] {
  return features.flatMap((feature) => {
    const family = territoriesByParent.get(String(feature.properties?.name ?? ""));
    const { geometry } = feature;
    if (!family || !("coordinates" in geometry) || geometry.type !== "MultiPolygon") return [feature];

    const polygons = geometry.coordinates as Polygon[];
    const polygonsByKey = new Map(polygons.map((polygon) => [polygonKey(polygon), polygon]));
    // Keep the original feature intact if the source no longer matches.
    if (polygonsByKey.size !== polygons.length || family.some(({ polygons }) => polygons.some((key) => !polygonsByKey.has(key)))) {
      return [feature];
    }

    const split = family.map(({ name, alpha2, alpha3, polygons }) => ({
      ...feature,
      properties: { name, "ISO3166-1-Alpha-2": alpha2, "ISO3166-1-Alpha-3": alpha3 },
      geometry: { ...geometry, coordinates: polygons.map((key) => {
        const polygon = polygonsByKey.get(key)!;
        polygonsByKey.delete(key);
        return polygon;
      }) }
    }));
    if (polygonsByKey.size === 0) return split;
    return [{ ...feature, geometry: { ...geometry, coordinates: [...polygonsByKey.values()] } }, ...split];
  });
}
