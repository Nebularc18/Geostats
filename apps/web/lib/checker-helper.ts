declare function GM_openInTab(
  url: string,
  options: { active: boolean; setParent: boolean },
): { close(): void; closed?: boolean };
declare function GM_getValue(key: string, fallback: string): string;
declare function GM_setValue(key: string, value: string): void;
declare function GM_deleteValue(key: string): void;
declare function GM_listValues(): string[];

export type CaptureTarget = {
  kind: "souvenirs" | "bookmarks" | "extremes";
  value: string;
};
export type CaptureRows = Record<string, Record<string, string | number>>;

// Serialized into the userscript. Keep dependencies inside these functions.
export function readCheckerRows(
  target: CaptureTarget,
  doc: Document,
): CaptureRows {
  const rows: CaptureRows = Object.create(null);
  const text = (node: Element | null) =>
    ((node as HTMLElement | null)?.innerText || node?.textContent)
      ?.trim()
      .replace(/\s+/g, " ") || "";
  const visible = (el: Element) =>
    !el.closest('[hidden],[aria-hidden="true"],template,nav,footer') &&
    el.getClientRects().length > 0;
  const gc = (node: Element) => {
    const href =
      node
        .querySelector('a[href*="/geocache/"],a[href*="coord.info/"]')
        ?.getAttribute("href") || "";
    return (
      href.match(/\/(GC[A-Z0-9]{1,38})(?:_|$|[/?#])/i)?.[1] ||
      text(node).match(/\bGC[A-Z0-9]{1,38}\b/)?.[0]
    )?.toUpperCase();
  };
  if (target.kind === "bookmarks") {
    for (const el of doc.querySelectorAll(
      'a[href*="/geocache/"],a[href*="coord.info/GC"],[data-gccode],tr,[data-testid*="cache-row"]',
    )) {
      if (!visible(el)) continue;
      const code =
        el.getAttribute("data-gccode")?.toUpperCase() ||
        el
          .getAttribute("href")
          ?.match(/\/(GC[A-Z0-9]{1,38})(?:_|$|[/?#])/i)?.[1]
          ?.toUpperCase() ||
        gc(el);
      if (code && /^GC[A-Z0-9]{1,38}$/.test(code))
        rows[code] = { gccode: code };
    }
  } else if (target.kind === "souvenirs") {
    for (const el of doc.querySelectorAll(
      '[data-souvenir-guid], [data-testid*="souvenir-card"], .souvenir, .souvenir-item, .souvenirItem, tr, li, article, a[href*="/souvenir/"]',
    )) {
      if (!visible(el)) continue;
      if (
        !el.matches(
          '[data-souvenir-guid], [data-testid*="souvenir-card"], .souvenir, .souvenir-item, .souvenirItem, a[href*="/souvenir/"]',
        ) &&
        !el.querySelector('img[src*="souvenir" i],a[href*="/souvenir/"]')
      )
        continue;
      const img = el.querySelector("img");
      const title = (
        el.getAttribute("data-title") ||
        text(
          el.querySelector(
            '[data-testid*="title"],.souvenir-name,.title,h2,h3,h4',
          ),
        ) ||
        img?.getAttribute("alt") ||
        img?.getAttribute("title") ||
        ""
      ).trim();
      const raw =
        el.getAttribute("data-date-discovered") ||
        el.querySelector("time")?.getAttribute("datetime") ||
        text(el);
      const iso = raw.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/);
      const named = raw.match(
        /\b(?:[A-Za-z]{3,9} \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9} \d{4})\b/,
      )?.[0];
      const date = iso
        ? [iso[1], iso[2].padStart(2, "0"), iso[3].padStart(2, "0")].join("-")
        : named && Number.isFinite(Date.parse(named + " UTC"))
          ? new Date(named + " UTC").toISOString().slice(0, 10)
          : "";
      if (
        !title ||
        title.length > 300 ||
        !date ||
        !Number.isFinite(Date.parse(date)) ||
        !new Date(date).toISOString().startsWith(date)
      )
        continue;
      const guid = (
        el.getAttribute("data-souvenir-guid") ||
        el.getAttribute("href") ||
        el.querySelector('a[href*="souvenir"]')?.getAttribute("href") ||
        ""
      ).match(/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i)?.[0];
      const key = "souvenir:" + (guid || title).toLowerCase();
      if (!rows[key] || guid)
        rows[key] = {
          title,
          date_discovered: date,
          ...(guid ? { souvenir_guid: guid } : {}),
        };
    }
  } else {
    const country = text(
      doc.querySelector(
        'select[name*="country" i] option:checked, #country option:checked, [data-testid="country"]',
      ),
    );
    if (country.toLowerCase() !== target.value.toLowerCase()) return rows;
    for (const select of doc.querySelectorAll<HTMLSelectElement>(
      'select[name*="region" i],select[name*="county" i],select#county,select#region',
    )) {
      if (select.value && !/^(?:0|-1|all)$/i.test(select.value)) return rows;
    }
    for (const el of doc.querySelectorAll(
      "tr, [data-extreme], .list-group-item",
    )) {
      if (!visible(el)) continue;
      const kind = (el.getAttribute("data-extreme") || text(el))
        .match(/^(highest|lowest)\b/i)?.[1]
        ?.toLowerCase();
      const code = gc(el);
      const meters = Array.from(
        text(el).matchAll(/(?:^|\s|\()(-?\d+(?:\.\d+)?)\s*m\b/gi),
      ).at(-1);
      if (kind && code && meters)
        rows[kind] = { gccode: code, elevation: Number(meters[1]), country };
    }
  }
  return rows;
}

// Serialized with the helper. Only follow visible pagination controls on the
// current list. Leave forms, unrelated links and navigation menus alone.
export function checkerPageAction(doc: Document, page: string) {
  const visible = (el: Element) =>
    el.getClientRects().length > 0 &&
    !el.closest('[hidden],[aria-hidden="true"],template');
  const anyVisible = (selector: string) =>
    Array.from(doc.querySelectorAll(selector)).some(visible);
  if (
    anyVisible(
      'input[type="password"],#challenge-running,#challenge-form,iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"]',
    )
  )
    return { state: "blocked" };
  if (
    doc.readyState !== "complete" ||
    anyVisible('[aria-busy="true"],[role="progressbar"]')
  )
    return { state: "loading" };
  const pager =
    '.pagination,.pager,[class*="pagination" i],[aria-label*="pagination" i],[data-testid*="pagination" i],.dataTables_paginate';
  let last = false;
  for (const el of doc.querySelectorAll<HTMLElement>(
    'a,button,[role="button"],input[type="button"],input[type="submit"]',
  )) {
    if (!visible(el)) continue;
    const container = el.closest(pager);
    const label = (
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      el.getAttribute("value") ||
      el.textContent ||
      ""
    )
      .trim()
      .replace(/\s+/g, " ");
    const more =
      /^(load|show|view) more( results| caches| souvenirs| geocaches)?$|^(visa|ladda) fler( cacher| souvenirer)?$/i.test(
        label,
      ) ||
      el.matches('[data-testid="load-more"],[data-testid="load-more-button"]');
    const next =
      (/^(next|nästa|weiter|suivant)$/i.test(label) &&
        /[?&](?:page|p|pageindex|offset)=\d+/i.test(
          el.getAttribute("href") || "",
        )) ||
      el.matches(
        '[rel~="next"],[data-testid*="next-page" i],[data-testid*="pagination-next" i]',
      ) ||
      /^(go to )?(the )?(next page|nästa sida|nächste seite|page suivante)$/i.test(
        label,
      ) ||
      (container &&
        (/^(next|nästa|weiter|suivant|›|»|>|→)$/i.test(label) ||
          el.closest(".next")));
    const current = container?.querySelector(
      '[aria-current="page"],.active,.current',
    );
    const numbered =
      current &&
      /^\d+$/.test(label) &&
      Number(label) === Number(current.textContent?.trim()) + 1;
    if (!next && !numbered && !more) continue;
    if (el.closest('[contenteditable="true"],[role="dialog"],header,footer'))
      continue;
    if (el.closest(':disabled,[disabled],[aria-disabled="true"],.disabled')) {
      last = true;
      continue;
    }
    const href = el.getAttribute("href");
    if (href && href !== "#") {
      // The legacy souvenir pager posts back to the same ASP.NET form.
      const postback =
        container &&
        /^javascript:__doPostBack\('[\w$]+','Page\$(?:Next|\d+)'\);?$/i.test(
          href,
        );
      if (!postback) {
        let url: URL;
        try {
          url = new URL(href, page);
        } catch {
          continue;
        }
        const here = new URL(page);
        if (
          url.origin !== here.origin ||
          url.pathname.replace(/\/$/, "") !==
            here.pathname.replace(/\/$/, "") ||
          url.username ||
          url.password ||
          url.href === here.href ||
          el.hasAttribute("download") ||
          (el.getAttribute("target") && el.getAttribute("target") !== "_self")
        )
          continue;
      }
    }
    if (
      el.closest("form") &&
      el.matches('button:not([type]),[type="submit"],a[href^="javascript:"]')
    ) {
      const action =
        el.getAttribute("formaction") ||
        el.closest("form")?.getAttribute("action") ||
        page;
      const here = new URL(page);
      let target: URL;
      try {
        target = new URL(action, page);
      } catch {
        continue;
      }
      if (
        target.origin !== here.origin ||
        target.pathname !== here.pathname ||
        !container
      )
        continue;
    }
    return { state: "next", control: el };
  }
  return { state: last ? "last" : "scroll" };
}

export function checkerHelper(
  origin: string,
  collect: typeof readCheckerRows,
  pageAction: typeof checkerPageAction,
) {
  const prefix = "geostats-checker:" + origin + ":";
  const request = prefix + "active";
  const load = (key: string) => {
    try {
      return JSON.parse(GM_getValue(key, "null"));
    } catch {
      return null;
    }
  };
  const clean = () => {
    for (const key of GM_listValues())
      if (key.startsWith(prefix) && !(load(key)?.expires > Date.now()))
        GM_deleteValue(key);
  };
  if (location.origin === origin) {
    clean();
    let background:
      | { token: string; tab: ReturnType<typeof GM_openInTab> }
      | undefined;
    function closeTab(token: string) {
      if (background?.token !== token) return;
      const { tab } = background;
      background = undefined;
      if (!tab.closed) tab.close();
    }
    window.addEventListener?.("pagehide", () => {
      if (!background) return;
      const token = background.token;
      closeTab(token);
      if (load(request)?.token === token) GM_deleteValue(request);
      GM_deleteValue(prefix + token);
    });
    document.addEventListener("geostats-checker", () => {
      const root = document.documentElement;
      const token = root.getAttribute("data-checker-token");
      if (!token || !/^[a-f0-9-]{36}$/.test(token)) return;
      const action = root.getAttribute("data-checker-action");
      if (
        location.pathname !== "/challenge-checkers" &&
        action !== "stop" &&
        action !== "refresh" &&
        !(action === "progress" && background?.token === token)
      )
        return;
      const key = prefix + token;
      const active = load(request);
      if (action === "start" || action === "refresh") {
        const refresh = action === "refresh";
        if (refresh && active?.expires > Date.now()) {
          root.setAttribute("data-checker-answer", "busy");
          return;
        }
        if (active) {
          closeTab(active.token);
          GM_deleteValue(prefix + active.token);
        }
        const kind = root.getAttribute("data-checker-kind");
        const value = root.getAttribute("data-checker-value") || "";
        const url =
          kind === "bookmarks" && /^BM[A-Z0-9]{1,38}$/.test(value)
            ? "https://www.geocaching.com/plan/lists/" + value
            : kind === "souvenirs"
              ? "https://www.geocaching.com/my/souvenirs.aspx"
              : kind === "extremes" && value.trim()
                ? "https://project-gc.com/Tools/MapNESW"
                : null;
        if (!url) return;
        GM_setValue(
          request,
          JSON.stringify({
            token,
            kind,
            refresh,
            value,
            expires: Date.now() + 15 * 60000,
          }),
        );
        if (refresh) {
          try {
            const tab = GM_openInTab(url + "#geostats-collect=" + token, {
              active: false,
              setParent: true,
            });
            background = { token, tab };
            window.setTimeout(() => closeTab(token), 15 * 60000);
          } catch {
            GM_deleteValue(request);
            return;
          }
        }
        root.setAttribute("data-checker-answer", "auto-ready");
      } else if (action === "stop") {
        closeTab(token);
        if (active?.token === token) GM_deleteValue(request);
        GM_deleteValue(key);
      } else if (active?.token === token && active.expires > Date.now()) {
        const stored = load(key);
        root.setAttribute(
          "data-checker-answer",
          stored?.overflow
            ? "overflow"
            : action === "progress"
              ? JSON.stringify({
                  rows: stored?.rows || {},
                  message: stored?.message,
                  ready: stored?.ready,
                  finished: stored?.finished,
                  paused: stored?.paused,
                  verified: stored?.verified,
                })
              : JSON.stringify(stored?.rows || {}),
        );
      } else clean();
    });
    return;
  }
  const geo = location.origin === "https://www.geocaching.com";
  const project = location.origin === "https://project-gc.com";
  const supported = () =>
    (geo &&
      /^\/(my\/souvenirs\.aspx|plan\/lists\/BM[A-Z0-9]+\/?$)/i.test(
        location.pathname,
      )) ||
    (project && location.pathname === "/Tools/MapNESW");
  if (
    !(geo && /^\/(my\/souvenirs|plan\/lists)/i.test(location.pathname)) &&
    !project
  )
    return false;
  if (!supported() || window.top !== window.self) return true;
  clean();
  const active = load(request);
  if (!active || !(active.expires > Date.now())) return true;
  const matches = () =>
    supported() &&
    (active.kind === "extremes"
      ? project
      : active.kind === "souvenirs"
        ? geo && /^\/my\/souvenirs\.aspx$/i.test(location.pathname)
        : geo &&
          location.pathname.replace(/\/$/, "").toUpperCase() ===
            "/PLAN/LISTS/" + active.value);
  if (!matches()) return true;
  // Only automate the tab launched for this session, including after reloads.
  const tabKey = prefix + "tab";
  let automatic = false;
  if ((geo || active.refresh) && typeof sessionStorage !== "undefined") {
    try {
      if (location.hash === "#geostats-collect=" + active.token) {
        sessionStorage.setItem(tabKey, active.token);
        history.replaceState(
          history.state,
          "",
          location.pathname + location.search,
        );
      }
      automatic = sessionStorage.getItem(tabKey) === active.token;
    } catch {
      /* Retain manual capture when browser storage is unavailable. */
    }
  }
  if (
    geo &&
    typeof sessionStorage !== "undefined" &&
    !automatic &&
    !location.hash?.includes("geostats-collect=")
  )
    return true;
  if (active.refresh && !automatic) return true;
  const refreshMap = project && active.refresh;
  if (refreshMap) {
    // Match only the country selector on the map form. A changed selector
    // must result in a fresh query before any displayed extremes can be used.
    const select = document.querySelector<HTMLSelectElement>(
      'select[name*="country" i],select#country',
    );
    const option =
      select &&
      Array.from(select.options).find(
        (o) => o.text.trim().toLowerCase() === active.value.toLowerCase(),
      );
    const form = select?.form;
    if (!select || !option) return true;
    if (select.selectedOptions[0] !== option) {
      if (
        !form ||
        form.method.toLowerCase() !== "get" ||
        !select.name ||
        select.multiple
      )
        return true;
      const target = new URL(form.action, location.href);
      if (
        target.origin !== location.origin ||
        target.pathname !== location.pathname ||
        new URL(location.href).searchParams.get(select.name) === option.value
      )
        return true;
      select.value = option.value;
      form.requestSubmit();
      return true;
    }
  }
  let previous = "";
  let stable = 0;
  let waiting = 0;
  let scrolled = false;
  let lastScrollHeight = 0;
  let paused = false;
  const status = document.createElement("button");
  status.style.cssText =
    "position:fixed;bottom:18px;right:18px;z-index:2147483647;padding:12px;background:#103b42;color:white;border:1px solid #61eeee;border-radius:8px;cursor:pointer";
  document.body.appendChild(status);
  const key = prefix + active.token;
  const refresh = () => {
    if (
      !matches() ||
      active.expires <= Date.now() ||
      load(request)?.token !== active.token
    ) {
      window.clearInterval(timer);
      status.remove();
      clean();
      return;
    }
    const stored = load(key);
    if (stored?.overflow) return;
    const rows = stored?.rows || {};
    const before = JSON.stringify(rows);
    const action =
      automatic && !paused ? pageAction(document, location.href) : null;
    const captured =
      action?.state === "blocked" ? {} : collect(active, document);
    if (active.kind === "extremes") {
      for (const key of Object.keys(rows)) delete rows[key];
    }
    Object.assign(rows, captured);
    if (JSON.stringify(rows).length > 750000) {
      status.textContent = "Geostats · too much data, cancel and retry";
      GM_setValue(
        key,
        JSON.stringify({ expires: active.expires, rows: null, overflow: true }),
      );
      window.clearInterval(timer);
      return;
    }
    const count = Object.keys(rows).length;
    const total = active.refresh
      ? document.querySelector(
          '[data-total-count],.dataTables_info,[data-testid="pagination-summary"]',
        )
      : null;
    const rawTotal =
      total?.getAttribute("data-total-count") ||
      total?.textContent?.match(/\bof\s+([0-9,]+)\b/i)?.[1];
    const expected =
      rawTotal && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(rawTotal)
        ? Number(rawTotal.replace(/,/g, ""))
        : undefined;
    const emptyList =
      active.kind === "bookmarks" && count === 0 && expected === 0;
    const signature = JSON.stringify([emptyList, Object.keys(captured)]);
    if (signature !== previous) {
      previous = signature;
      stable = 0;
      scrolled = false;
    } else stable++;
    let message = "Review the captured rows in Geostats.";
    let ready = count > 0;
    let finished = false;
    let verified = false;
    let pending = stored?.pending ?? false;
    let advance: (() => void) | undefined;
    if (automatic) {
      ready = false;
      if (before !== JSON.stringify(rows)) {
        pending = false;
        waiting = 0;
      }
      if (paused) {
        message = "Paused. Check the source total before attaching.";
        ready = count > 0;
      } else if (action?.state === "blocked") {
        message = "Waiting for sign-in or verification on the source site.";
      } else if (pending) {
        if (++waiting >= 12) {
          paused = true;
          message = "No new entries. Check the source page before attaching.";
        } else message = "Waiting for the next page…";
      } else if (
        (!Object.keys(captured).length && !emptyList) ||
        action?.state === "loading" ||
        stable < 2
      ) {
        message = "Waiting for entries to load…";
      } else if (refreshMap) {
        finished = ready = !!rows.highest && !!rows.lowest;
        message = finished
          ? "Country extremes captured."
          : "Waiting for both country extremes.";
      } else if (action?.control) {
        const control = action.control;
        message = "Loading the next page…";
        pending = true;
        waiting = 0;
        advance = () => control.click();
      } else if (
        action?.state === "scroll" &&
        (!scrolled || document.documentElement.scrollHeight > lastScrollHeight)
      ) {
        lastScrollHeight = document.documentElement.scrollHeight;
        scrolled = true;
        stable = 0;
        message = "Checking for more entries…";
        advance = () =>
          window.scrollTo(0, document.documentElement.scrollHeight);
      } else {
        ready = true;
        finished = true;
        if (active.refresh) {
          verified = expected !== undefined && expected === count;
          if (expected !== undefined && !verified) {
            finished = false;
            paused = true;
          }
        }
        message =
          action?.state === "last"
            ? "Reached the last page. Review the total."
            : "No more pages detected. Review the total.";
      }
    } else if (geo)
      message = "Manual capture. Load each page and check the total.";
    // Persist before clicking so a full page navigation cannot lose the previous batch.
    if (
      before !== JSON.stringify(rows) ||
      stored?.message !== message ||
      stored?.ready !== ready ||
      stored?.pending !== pending ||
      stored?.finished !== finished ||
      stored?.paused !== paused ||
      stored?.verified !== verified
    )
      GM_setValue(
        key,
        JSON.stringify({
          expires: active.expires,
          rows,
          pending,
          finished,
          paused,
          verified,
          message,
          ready,
        }),
      );
    status.textContent =
      "Geostats · " +
      count +
      " captured · " +
      message +
      (automatic ? (paused ? " Resume" : " Pause") : "");
    advance?.();
  };
  status.title = automatic
    ? "Pause or resume automatic loading"
    : "Stop collecting on this page";
  status.onclick = () => {
    if (!automatic) {
      window.clearInterval(timer);
      status.remove();
      return;
    }
    paused = !paused;
    waiting = 0;
    stable = 0;
    const stored = load(key);
    if (stored) GM_setValue(key, JSON.stringify({ ...stored, pending: false }));
    refresh();
  };
  const timer = window.setInterval(refresh, 1500);
  refresh();
  return true;
}
