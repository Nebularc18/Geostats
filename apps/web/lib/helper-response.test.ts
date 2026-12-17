import assert from "node:assert/strict";
import test from "node:test";
import { GET as download } from "../app/mysteries/tampermonkey.user.js/route.ts";
import { GET as check } from "../app/mysteries/tampermonkey.meta.js/route.ts";

test("old helper URLs and metadata checks use the public origin behind a proxy", async (t) => {
  const previous = process.env.WEB_ORIGIN;
  t.after(() => {
    if (previous === undefined) delete process.env.WEB_ORIGIN;
    else process.env.WEB_ORIGIN = previous;
  });
  delete process.env.WEB_ORIGIN;
  const request = (path: string) => new Request("http://internal:3000/mysteries/" + path, {
    headers: { "x-forwarded-host": "untrusted.example", "x-forwarded-proto": "http" },
  });
  assert.equal(check(request("tampermonkey.meta.js")).status, 503);
  assert.equal(download(request("tampermonkey.user.js")).status, 503);
  process.env.WEB_ORIGIN = "https://geo.example";
  const metadata = check(request("tampermonkey.meta.js"));
  const script = download(request("tampermonkey.user.js"));
  for (const response of [metadata, script]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-type") ?? "", /javascript/);
  }
  const header = await metadata.text();
  assert.ok(header.includes("https://geo.example/mysteries/tampermonkey.user.js"));
  assert.ok(header.includes("https://geo.example/mysteries/tampermonkey.meta.js"));
  const source = await script.text();
  assert.ok(source.startsWith(header));
  assert.equal(await download(request("tampermonkey.user.js?v=2.21.0")).text(), source);
});
