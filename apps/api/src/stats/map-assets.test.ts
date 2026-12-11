import test from "node:test";
import assert from "node:assert/strict";
import { loadProfileMapAsset, loadWorldMapTemplate } from "./map-assets";
import { renderPublicScratchMapSvg } from "./public-profile-renderer";

const expectedAssets = [
  "ProjectGC_World.svg",
  "ProjectGC_Sweden_municipalities.svg",
  "ProjectGC_Sweden_regions.svg",
  "ProjectGC_Sweden_region_Blekinge.svg",
  "ProjectGC_Sweden_region_Halland.svg",
  "ProjectGC_Sweden_region_Jnkping.svg",
  "ProjectGC_Sweden_region_Jonkoping.svg",
  "ProjectGC_Sweden_region_Kalmar.svg",
  "ProjectGC_Sweden_region_Kronoberg.svg",
  "ProjectGC_Sweden_region_Skane.svg",
  "ProjectGC_Sweden_region_Skne.svg",
  "ProjectGC_Iceland_municipalities.svg",
  "ProjectGC_Iceland_regions.svg",
  "ProjectGC_Iceland_region_Hofudborgarsvaedi.svg",
  "ProjectGC_Iceland_region_Sudurland.svg",
  "ProjectGC_Iceland_region_Sudurnes.svg"
];

test("loadProfileMapAsset renders all 16 ProjectGC SVG map assets and rejects unknown names", async () => {
  for (const asset of expectedAssets) {
    const svg = await loadProfileMapAsset(asset);
    assert.ok(svg, `Expected ${asset} to resolve`);
    assert.match(svg, /^<svg\b[^>]*>[\s\S]+<\/svg>$/);
  }
  assert.equal(await loadProfileMapAsset("ProjectGC_DoesNotExist.svg"), null);
  assert.equal(await loadProfileMapAsset("toString"), null);

  const blekinge = await loadProfileMapAsset("ProjectGC_Sweden_region_Blekinge.svg");
  assert.match(blekinge ?? "", /#kommuner path\[id="/);
  const sudurnes = await loadProfileMapAsset("ProjectGC_Iceland_region_Sudurnes.svg");
  assert.match(sudurnes ?? "", /#layer1 path\[id="/);
});

test("optimized ProjectGC_World.svg integrates with renderPublicScratchMapSvg", async () => {
  const template = await loadWorldMapTemplate();
  const rendered = renderPublicScratchMapSvg(
    { gcUsername: "Tester" },
    { totalFinds: 42, countries: [{ key: "Sweden", count: 42 }] },
    template
  );
  assert.match(rendered, /<title>Sweden: 42<\/title>/);
  assert.match(rendered, /fill="#22b8a6"[^>]*><title>Sweden: 42<\/title>/);
});
