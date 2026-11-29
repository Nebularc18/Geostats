import { countryNameKey } from "./country-names";

const turkeyCountryKey = countryNameKey("Türkiye");

export function isTurkeyScratchCountry(country: string) {
  return countryNameKey(country) === turkeyCountryKey;
}

// Province rollups follow the Turkish Ministry of Culture and Tourism’s province directory.
const provincesByRegion = {
  "Mediterranean": ["Adana", "Antalya", "Burdur", "Hatay", "Isparta", "Kahramanmaraş", "Mersin", "Osmaniye"],
  "Eastern Anatolia": ["Ağrı", "Ardahan", "Bingöl", "Bitlis", "Elazığ", "Erzincan", "Erzurum", "Hakkâri", "Iğdır", "Kars", "Malatya", "Muş", "Tunceli", "Van"],
  "Aegean": ["Afyonkarahisar", "Aydın", "Denizli", "İzmir", "Kütahya", "Manisa", "Muğla", "Uşak"],
  "Southeastern Anatolia": ["Adıyaman", "Batman", "Diyarbakır", "Gaziantep", "Kilis", "Mardin", "Siirt", "Şırnak", "Şanlıurfa"],
  "Central Anatolia": ["Ankara", "Aksaray", "Çankırı", "Eskişehir", "Karaman", "Kayseri", "Kırıkkale", "Kırşehir", "Konya", "Nevşehir", "Niğde", "Sivas", "Yozgat"],
  "Black Sea": ["Amasya", "Artvin", "Bartın", "Bayburt", "Bolu", "Çorum", "Düzce", "Giresun", "Gümüşhane", "Karabük", "Kastamonu", "Ordu", "Rize", "Samsun", "Sinop", "Tokat", "Trabzon", "Zonguldak"],
  "Marmara": ["Balıkesir", "Bilecik", "Bursa", "Çanakkale", "Edirne", "İstanbul", "Kırklareli", "Kocaeli", "Sakarya", "Tekirdağ", "Yalova"]
};

function provinceKey(name: string) {
  return name.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
}

const provinces = new Map(Object.entries(provincesByRegion).flatMap(([region, names]) =>
  names.map((name) => [provinceKey(name), { region, province: name }] as const)
));

export function turkeyScratchProvince(name: string) {
  const key = provinceKey(name);
  return provinces.get(key === "icel" ? "mersin" : key);
}

type Position = [number, number];
type Polygon = Position[][];

type TurkeyRegionGeoJson = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: { name: string };
    geometry: { type: "Polygon"; coordinates: Polygon } | { type: "MultiPolygon"; coordinates: Polygon[] };
  }>;
};

export const TURKEY_REGION_BOUNDARY_SOURCE = {
  id: "turkey-regions",
  async load(): Promise<TurkeyRegionGeoJson> {
    // The bundled asset shares province boundaries with the Counties layer.
    return (await import("./map-assets/turkey-regions.json")).default as unknown as TurkeyRegionGeoJson;
  }
};

export type ScratchBoundarySource = string | typeof TURKEY_REGION_BOUNDARY_SOURCE;
