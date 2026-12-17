import { userscript, userscriptMetadata } from "./mystery-userscript.ts";

export function helperResponse(request: Request, metadata: boolean) {
  // The download and metadata both control where future updates come from.
  // Never derive that trust decision from forwarding headers.
  const configured = process.env.WEB_ORIGIN?.trim();
  const url = new URL(configured || request.url);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((!configured && !local) || !["http:", "https:"].includes(url.protocol)) {
    return new Response("Set WEB_ORIGIN to the public Geostats URL.", { status: 503 });
  }
  const origin = url.origin;
  return new Response(metadata ? userscriptMetadata(origin) : userscript(origin), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
