import type { QueryDraft } from "./route-query";

declare function GM_getValue(key: string, fallback: string): string;
declare function GM_setValue(key: string, value: string): void;
declare function GM_deleteValue(key: string): void;
declare function GM_listValues(): string[];

// Serialized into the installed userscript. Keep all runtime dependencies local.
export function routeQueryHelper(appOrigin: string) {
  const prefix = "geostats-route:" + appOrigin + ":";
  const ttl = 30 * 60 * 1000;
  const valid = (token: string) => /^[a-f0-9-]{36}$/.test(token);
  const read = (key: string) => {
    try {
      const item = JSON.parse(GM_getValue(key, "null"));
      if (item?.expires > Date.now()) return item.draft as QueryDraft;
    } catch {
      /* Discard malformed or expired drafts. */
    }
    GM_deleteValue(key);
    return null;
  };
  if (location.origin === appOrigin) {
    if (location.pathname === "/travel") {
      for (const key of GM_listValues()) if (key.startsWith(prefix)) read(key);
    }
    document.addEventListener("geostats-route", () => {
      const root = document.documentElement;
      try {
        const { token, draft } = JSON.parse(
          root.getAttribute("data-geostats-route") || "null",
        );
        if (
          location.pathname !== "/travel" ||
          !valid(token) ||
          typeof draft?.kml !== "string" ||
          draft.kml.length > 5000000 ||
          typeof draft.name !== "string" ||
          typeof draft.cacheType !== "string" ||
          typeof draft.includeFound !== "boolean" ||
          !Number.isFinite(draft.radiusKm)
        )
          return;
        for (const key of GM_listValues())
          if (key.startsWith(prefix)) read(key);
        GM_setValue(
          prefix + token,
          JSON.stringify({ draft, expires: Date.now() + ttl }),
        );
        root.setAttribute("data-geostats-route-ready", token);
      } catch {
        /* Travel offers the file download when storage is unavailable. */
      }
    });
    return;
  }
  if (location.origin !== "https://www.geocaching.com") return;
  const isRoute = /^\/my\/userroutes?\.aspx$/i.test(location.pathname);
  if (window.top !== window.self) return;
  const incoming = new URLSearchParams(location.hash.slice(1)).get(
    "geostats-route",
  );
  const token = incoming ?? sessionStorage.getItem(prefix);
  if (!token || !valid(token)) return;
  const draft = read(prefix + token);
  if (!draft) {
    sessionStorage.removeItem(prefix);
    return;
  }
  if (incoming) {
    sessionStorage.setItem(prefix, token);
    history.replaceState(null, "", location.pathname + location.search);
  }
  const panel = document.createElement("aside");
  panel.style.cssText =
    "position:fixed;bottom:16px;right:16px;z-index:2147483647;max-width:min(360px,90vw);max-height:60vh;overflow:auto;background:white;color:#18302c;padding:16px;border:2px solid #19775c;border-radius:12px;font:14px/1.5 system-ui;box-shadow:0 4px 20px #0003";
  const heading = document.createElement("strong");
  heading.textContent = "Geostats · " + draft.name;
  const details = document.createElement("p");
  details.textContent = [
    draft.radiusKm + " km",
    draft.cacheType || "All types",
    draft.includeFound ? "Include found" : "Exclude found",
    "Enabled only",
    "GPX",
  ].join(" · ");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const fill = document.createElement("button");
  const close = document.createElement("button");
  fill.type = close.type = "button";
  fill.textContent = "Fill query settings";
  close.textContent = "Dismiss";
  panel.append(heading, details, status, fill, close);
  document.body.append(panel);
  function attach() {
    const input = document.querySelector<HTMLInputElement>(
      'input[type=file][id$="uxGPXFile"]',
    );
    if (!input || input.disabled || input.files?.length) return;
    observer.disconnect();
    try {
      const files = new DataTransfer();
      files.items.add(
        new File([draft!.kml], draft!.name.replace(/[/\\]/g, "-") + ".kml", {
          type: "application/vnd.google-earth.kml+xml",
        }),
      );
      input.files = files.files;
      if (!input.files.length) throw new Error();
      status.textContent =
        "Route file ready. Upload, preview and save privately. Under Your Created Routes choose Create Pocket Query of Route.";
    } catch {
      status.textContent =
        "Download the KML in Travel and choose that file here.";
    }
  }
  const observer = new MutationObserver(attach);
  if (isRoute) {
    status.textContent =
      "Choose Upload a Route. After saving, choose Create Pocket Query of Route in this tab.";
    observer.observe(document.body, { subtree: true, childList: true });
    attach();
  } else {
    status.textContent =
      "Check that this is the right route before filling. Review every setting before submitting.";
  }
  function dismiss() {
    observer.disconnect();
    GM_deleteValue(prefix + token);
    if (sessionStorage.getItem(prefix) === token)
      sessionStorage.removeItem(prefix);
    panel.remove();
  }
  close.onclick = dismiss;
  window.setTimeout(
    dismiss,
    Math.max(
      0,
      JSON.parse(GM_getValue(prefix + token, "{}")).expires - Date.now(),
    ),
  );
  fill.onclick = () => {
    const fields = Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        "input,select",
      ),
    ).filter((field) => !field.disabled && field.getClientRects().length);
    const label = (field: HTMLInputElement | HTMLSelectElement) =>
      (
        field.getAttribute("aria-label") ||
        field.labels?.[0]?.textContent ||
        field.getAttribute("placeholder") ||
        ""
      )
        .trim()
        .replace(/[:*]+$/, "")
        .trim()
        .toLowerCase();
    const name = fields.find(
      (f) =>
        f instanceof HTMLInputElement &&
        f.type === "text" &&
        (label(f) === "query name" || /(?:tb|txt|ux)queryname$/i.test(f.id)),
    );
    if (!name) {
      status.textContent =
        "Open Create Pocket Query of Route. If the form is not recognized, enter the settings above manually.";
      return;
    }
    const changed: string[] = [];
    function update(
      field: HTMLInputElement | HTMLSelectElement,
      value: string | boolean,
      title: string,
    ) {
      if (typeof value === "boolean" && field instanceof HTMLInputElement)
        field.checked = value;
      else field.value = String(value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      changed.push(title);
    }
    update(name, draft.name, "name");
    for (const field of fields) {
      const key = label(field);
      if (field instanceof HTMLInputElement && field.type === "checkbox") {
        if (/^(i (haven't|haven’t|have not) found|not found by me)$/.test(key))
          update(field, !draft.includeFound, "found filter");
        if (key === "is enabled") update(field, true, "enabled");
      }
      if (
        field instanceof HTMLInputElement &&
        field.type === "radio" &&
        /^gpx(\b|$)/.test(key)
      )
        update(field, true, "GPX");
      if (
        field instanceof HTMLInputElement &&
        ["range", "number"].includes(field.type) &&
        key === "search radius (km)"
      ) {
        const probe = field.cloneNode() as HTMLInputElement;
        probe.value = String(draft.radiusKm);
        if (probe.valueAsNumber === draft.radiusKm && probe.validity.valid)
          update(field, probe.value, "radius");
      }
      if (!(field instanceof HTMLSelectElement)) continue;
      const options = Array.from(field.options).filter((o) => !o.disabled);
      const match = options.find((o) => {
        const text = o.text.trim().toLowerCase();
        if (/^(output )?format$/.test(key)) return /^gpx(\b|$)/.test(text);
        if (/^cache type$/.test(key))
          return text === (draft.cacheType || "All types").toLowerCase();
        if (/^search radius( \(km\))?$/.test(key))
          return (
            (/^[\d.,]+\s*km$/.test(text) ||
              (key.endsWith("(km)") && /^[\d.,]+$/.test(text))) &&
            parseFloat(text.replace(",", ".")) === draft.radiusKm
          );
        return false;
      });
      if (match) update(field, match.value, key);
    }
    status.textContent =
      "Filled " +
      changed.join(", ") +
      ". Set remaining options manually and check the route, schedule and delivery before submitting.";
  };
}
