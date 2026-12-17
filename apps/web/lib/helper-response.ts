import { userscript, userscriptMetadata } from "./mystery-userscript.ts";

export function helperResponse(request: Request, metadata: boolean) {
  const requestUrl = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host") || requestUrl.host;
  const forwardedProtocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProtocol === "https" ? "https" : requestUrl.protocol === "https:" ? "https" : "http";
  const origin = new URL(`${protocol}://${host}`).origin;
  return new Response(metadata ? userscriptMetadata(origin) : userscript(origin), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
