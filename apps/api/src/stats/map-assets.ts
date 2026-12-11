import { readFile } from "fs/promises";
import { join } from "path";

const assetDir = join(__dirname, "map-assets");
const fileCache = new Map<string, Promise<string>>();
const renderedCache = new Map<string, Promise<string | null>>();

type MapVariant = {
  base: "sweden" | "iceland";
  w: string;
  h: string;
  vb?: string;
  borders?: boolean;
  regions?: boolean;
  defaultStyle?: string;
  styles?: Record<string, string[]>;
};

let variantsPromise: Promise<Record<string, MapVariant>> | null = null;

function readAsset(name: string) {
  let pending = fileCache.get(name);
  if (!pending) {
    pending = readFile(join(assetDir, name), "utf8").catch((error) => {
      fileCache.delete(name);
      throw error;
    });
    fileCache.set(name, pending);
  }
  return pending;
}

function loadVariants() {
  if (!variantsPromise) {
    variantsPromise = readAsset("map-variants.json")
      .then((raw) => JSON.parse(raw) as Record<string, MapVariant>)
      .catch((error) => {
        variantsPromise = null;
        throw error;
      });
  }
  return variantsPromise;
}

export function loadWorldMapTemplate() {
  return readAsset("ProjectGC_World.svg");
}

function buildVariantCss(variant: MapVariant) {
  const rules: string[] = [];
  if (variant.base === "sweden") {
    rules.push(".kommun{fill:#e8e8e3;fill-rule:evenodd;stroke:#aaaaaa;stroke-width:0.22}");
    if (variant.defaultStyle) {
      rules.push(`#kommuner path{${variant.defaultStyle}}`);
    }
  } else if (variant.defaultStyle) {
    rules.push(`#layer1 path{${variant.defaultStyle}}`);
  }
  if (variant.styles) {
    for (const [style, ids] of Object.entries(variant.styles)) {
      const selector = ids.map((id) => `[id="${id}"]`).join(",");
      rules.push(`${selector}{${style}}`);
    }
  }
  return `<style>${rules.join("")}</style>`;
}

async function renderVariant(asset: string): Promise<string | null> {
  if (asset === "ProjectGC_World.svg") {
    return loadWorldMapTemplate();
  }
  const variants = await loadVariants();
  const variant = variants[asset];
  if (!variant) {
    return null;
  }
  const vbAttr = variant.vb ? ` viewBox="${variant.vb}"` : "";
  const css = buildVariantCss(variant);
  if (variant.base === "sweden") {
    const [base, borders] = await Promise.all([
      readAsset("sweden-base.svg"),
      variant.borders ? readAsset("sweden-region-borders.svg") : Promise.resolve("")
    ]);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${variant.w}" height="${variant.h}"${vbAttr}>${css}${base}${borders}</svg>`;
  }
  const [layer1, regions, glaciers] = await Promise.all([
    readAsset("iceland-layer1.svg"),
    variant.regions ? readAsset("iceland-regions.svg") : Promise.resolve(""),
    readAsset("iceland-glaciers.svg")
  ]);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${variant.w}" height="${variant.h}"${vbAttr}>${css}${layer1}${regions}${glaciers}</svg>`;
}

export function loadProfileMapAsset(asset: string): Promise<string | null> {
  let pending = renderedCache.get(asset);
  if (!pending) {
    pending = renderVariant(asset).catch((error) => {
      renderedCache.delete(asset);
      throw error;
    });
    renderedCache.set(asset, pending);
  }
  return pending;
}
