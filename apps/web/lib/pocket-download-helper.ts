declare function GM_getValue(key: string, fallback: string): string;
declare function GM_setValue(key: string, value: string): void;
declare function GM_deleteValue(key: string): void;
declare function GM_listValues(): string[];

// Serialized into the userscript. Send only the file and correlation ID,
// never Geocaching credentials or the download URL.
export function pocketDownloadHelper(appOrigin: string) {
  const prefix = "geostats-pq:" + appOrigin + ":";
  const valid = (id: string) => /^[a-f0-9]{36}$/.test(id);
  if (location.origin === appOrigin) {
    document.addEventListener("geostats-pq-track", () => {
      if (location.pathname !== "/travel") return;
      const root = document.documentElement;
      try {
        const { id, name, expires } = JSON.parse(
          root.getAttribute("data-geostats-pq") || "null",
        );
        if (!valid(id)) return;
        if (!name) GM_deleteValue(prefix + id);
        else if (
          typeof name === "string" &&
          name.length <= 100 &&
          expires > Date.now()
        ) {
          GM_setValue(prefix + id, JSON.stringify({ name, expires }));
          root.setAttribute("data-geostats-pq-ready", id);
        }
      } catch {
        /* Travel still accepts manual files. */
      }
    });
    return;
  }
  if (
    location.origin !== "https://www.geocaching.com" ||
    !/^\/pocket\/(default\.aspx)?$/i.test(location.pathname) ||
    window.top !== window.self
  )
    return;
  const queries = new Map<string, string>();
  for (const key of GM_listValues()) {
    if (!key.startsWith(prefix)) continue;
    try {
      const item = JSON.parse(GM_getValue(key, "null"));
      if (item?.expires > Date.now() && valid(key.slice(prefix.length))) {
        queries.set(item.name, key.slice(prefix.length));
        continue;
      }
    } catch {
      /* Remove stale entries. */
    }
    GM_deleteValue(key);
  }
  if (!queries.size) return;
  function decorate() {
    for (const row of document.querySelectorAll(
      "#DownloadablePQs tr, #uxOfflinePQTable tr",
    )) {
      if (row.querySelector("[data-geostats-import]")) continue;
      const id = Array.from(row.querySelectorAll("a,td,span,strong"))
        .map((node) => queries.get(node.textContent?.trim() || ""))
        .find(Boolean);
      if (!id) continue;
      const link = Array.from(
        row.querySelectorAll<HTMLAnchorElement>("a[href]"),
      ).find(
        (a) =>
          a.origin === location.origin &&
          /^\/pocket\//i.test(a.pathname) &&
          (/\/download[^/]*$/i.test(a.pathname) ||
            /\.(zip|gpx)$/i.test(a.pathname)),
      );
      if (!link) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.geostatsImport = "1";
      button.textContent = "Import into Geostats";
      button.style.marginLeft = "8px";
      link.after(button);
      const url = link.href;
      button.onclick = (event) => {
        if (
          !event.isTrusted ||
          button.disabled ||
          !link.getClientRects().length ||
          link.href !== url
        )
          return;
        const popup = window.open(appOrigin + "/travel#query-import", "_blank");
        if (!popup) {
          button.textContent = "Allow pop-ups and retry";
          return;
        }
        button.disabled = true;
        button.textContent = "Connecting to Travel…";
        const stop = () => {
          window.removeEventListener("message", ready);
          window.clearTimeout(timer);
          button.disabled = false;
          button.textContent = "Import into Geostats";
        };
        const ready = async (e: MessageEvent) => {
          if (
            e.source !== popup ||
            e.origin !== appOrigin ||
            e.data !== "geostats-pq-ready"
          )
            return;
          window.removeEventListener("message", ready);
          window.clearTimeout(timer);
          button.textContent = "Downloading…";
          try {
            const item = JSON.parse(GM_getValue(prefix + id, "null"));
            if (!(item?.expires > Date.now())) throw new Error();
            const response = await fetch(url, {
              credentials: "same-origin",
              mode: "same-origin",
              redirect: "error",
              signal: AbortSignal.timeout(90000),
            });
            if (
              !response.ok ||
              Number(response.headers.get("content-length")) > 25000000
            )
              throw new Error();
            const blob = await response.blob();
            if (!blob.size || blob.size > 25000000) throw new Error();
            // Send bytes only. The receiver checks the pending account and file signature.
            popup.postMessage({ type: "geostats-pq", id, blob }, appOrigin);
          } catch {
            popup.postMessage(
              { type: "geostats-pq", id, error: true },
              appOrigin,
            );
          } finally {
            stop();
          }
        };
        const timer = window.setTimeout(stop, 60000);
        window.addEventListener("message", ready);
      };
    }
  }
  decorate();
  new MutationObserver(decorate).observe(document.body, {
    childList: true,
    subtree: true,
  });
}
