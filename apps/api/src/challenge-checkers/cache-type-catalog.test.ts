import assert from "node:assert/strict";
import test from "node:test";
import { cacheTypeOptions } from "@geostats/shared";

test("returns the full canonical catalog and preserves imported custom types", () => {
  const options = cacheTypeOptions(["Unknown (Mystery) Cache", "Partner Cache"]);
  assert.equal(options.filter((option) => !option.id.startsWith("custom:")).length, 19);
  assert.equal(options.find((option) => option.id === "8")?.imported, true);
  assert.deepEqual(options.find((option) => option.label === "Partner Cache"), {
    id: "custom:partner cache",
    label: "Partner Cache",
    aliases: [],
    imported: true
  });
});
