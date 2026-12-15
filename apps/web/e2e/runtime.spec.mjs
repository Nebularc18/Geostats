import { expect, test } from "@playwright/test";
import { installations } from "./runtime.config.mjs";

for (const installation of installations) {
  const loginUrl = `http://127.0.0.1:${installation.port}/login`;

  test(`${installation.name}: initial HTML and first API request use runtime settings`, async ({ page, request }) => {
    const response = await request.get(loginUrl);
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).not.toContain("sk_test_browser_only_never_public");
    const script = html.match(/<script\b[^>]*id="geostats-runtime-config"[^>]*>([\s\S]*?)<\/script>/);
    expect(script).not.toBeNull();
    expect(JSON.parse(script[1])).toEqual({
      apiUrl: installation.apiUrl,
      authMode: installation.name,
      authProviderName: `Provider ${installation.name}`,
      clerkPublishableKey: installation.key,
      devAutoLogin: installation.devAutoLogin
    });

    const apiRequests = [];
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/auth/**", async (route) => {
      apiRequests.push(route.request().url());
      await route.fulfill({
        headers: {
          "access-control-allow-origin": new URL(loginUrl).origin,
          "access-control-allow-credentials": "true"
        },
        json: { mode: installation.name, providerName: `Provider ${installation.name}` }
      });
    });
    const configResponse = page.waitForResponse(`${installation.apiUrl}/auth/config`);
    await page.goto(loginUrl);
    expect((await configResponse).ok()).toBe(true);
    if (installation.name === "password") {
      await expect(page.getByLabel("Email")).toBeVisible();
      await expect(page.getByLabel("Password")).toBeVisible();
    } else {
      await expect(page.getByRole("link", { name: "Continue in dev mode" })).toHaveAttribute("href", `${installation.apiUrl}/auth/dev`);
    }
    expect(apiRequests.length).toBeGreaterThan(0);
    expect(apiRequests.every((url) => url === `${installation.apiUrl}/auth/config`)).toBe(true);
    expect(errors).toEqual([]);
  });

  test(`${installation.name}: unavailable API uses runtime auth fallback`, async ({ page }) => {
    await page.route("**/auth/**", (route) => route.abort());
    await page.goto(loginUrl);
    if (installation.name === "password") {
      await expect(page.getByLabel("Email")).toBeVisible();
    } else {
      await expect(page.getByRole("link", { name: "Continue in dev mode" })).toHaveAttribute("href", `${installation.apiUrl}/auth/dev`);
    }
  });
}


test("GSAK completion refreshes the sidebar and import history without a reload", async ({ page }) => {
  const { port, apiUrl } = installations[0];
  const origin = `http://127.0.0.1:${port}`;
  let lastImportedAt = null;
  await page.route(`${apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/collector/gsak/status": { connected: true, lastImportedAt },
      "/imports/hub": { sources: [], issues: [] },
      "/imports": { imports: lastImportedAt ? [{
        id: "gsak-1", source: "GSAK", fileName: "sync.gpx", status: "COMPLETED", createdAt: lastImportedAt,
      }] : [] },
    };
    await route.fulfill({
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type",
      },
      json: responses[path] ?? {},
    });
  });
  await page.goto(`${origin}/imports`);
  await expect(page.getByRole("link", { name: "No imports yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download a new connector" })).toBeVisible();
  lastImportedAt = new Date().toISOString();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("link", { name: "Synced today" })).toBeVisible();
  await expect(page.getByText("sync.gpx")).toBeVisible();
});

test("GSAK offers one-click import after downloading the current connector", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  const fileName = "Geostats-Import.gsk";
  const launchUrl = `gsak://%FF/macro/Geostats-Import?${"a".repeat(64)}`;
  let updated = false;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/imports": { imports: [] },
      "/collector/gsak/status": {
        connected: true, lastImportedAt: "2026-08-01T12:00:00Z",
        scriptVersion: updated ? "1.9" : "1.8",
        latestScriptVersion: "1.9", updateAvailable: !updated,
        launchUrl: updated ? launchUrl : null,
      },
      "/collector/gsak/setup": { fileName, scriptVersion: "1.9", macro: "# MacVersion = 1.9", launchUrl },
    };
    if (path === "/collector/gsak/setup" && route.request().method() === "POST") updated = true;
    await route.fulfill({
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
      },
      json: responses[path] ?? {},
    });
  });
  await page.goto(`${origin}/imports`);
  const banner = page.getByRole("status").filter({ hasText: "GSAK import script update available" });
  const lastImport = page.getByText(/^Last GSAK import:/);
  await expect(lastImport).toBeVisible();
  const previousDate = await lastImport.innerText();
  await expect(banner).toBeVisible();
  const importLink = page.getByRole("link", { name: "Import from GSAK" });
  await expect(importLink).toHaveCount(0);
  await expect(banner).toContainText("Your last download was version 1.8");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download updated script" }).click();
  expect((await downloadPromise).suggestedFilename()).toBe(fileName);
  await expect(banner).toHaveCount(0);
  await expect(page.getByText(`Connector downloaded. Open ${fileName}`, { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download a new connector" })).toBeVisible();
  await expect(importLink).toHaveAttribute("href", launchUrl);
  await expect(lastImport).toHaveText(previousDate);
  await page.reload();
  await expect(importLink).toHaveAttribute("href", launchUrl);

  await page.goto(`${origin}/upload`);
  await expect(lastImport).toHaveText(previousDate);
  const uploadDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download a new connector" }).click();
  await uploadDownload;
  await expect(page.getByText(/Connector downloaded\. Open/)).toBeVisible();
  await expect(lastImport).toHaveText(previousDate);
  expect(errors).toEqual([]);
});

async function openMysteryImport(page) {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  const owned = new Map();
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, PUT, OPTIONS",
      "access-control-allow-headers": "content-type, x-geostats-account-id",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path.startsWith("/mysteries/")) expect(request.headers()["x-geostats-account-id"]).toBe("user-1");
    if (request.method() === "PUT" && path.startsWith("/mysteries/")) {
      const { mystery, revision } = request.postDataJSON();
      owned.set(mystery.id, { clientId: mystery.id, mystery, revision, sharedWith: [] });
      return route.fulfill({ headers, json: { mystery, revision } });
    }
    const responses = {
      "/auth/me": { user: { id: "user-1" } },
      "/profile": { profile: { userId: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/mysteries/owned": { mysteries: [...owned.values()], deletedClientIds: [] },
      "/mysteries/shared": { mysteries: [] }
    };
    await route.fulfill({ headers, json: responses[path] ?? {} });
  });
  const listing = "Count the hats.\n\nThe circus comes to town.";
  const payload = { gcCode: "GC123", name: "Circus puzzle", latitude: 59, longitude: 18,
    clues: [`Puzzle listing:\n${listing}`, "Listing hint:\nLook up", "Remember the rabbits"] };
  await page.goto(`${origin}/mysteries#mystery-import=${encodeURIComponent(JSON.stringify(payload))}`);
  const importDialog = page.getByRole("dialog", { name: "Review proposed Mystery import" });
  return { origin, owned, listing, payload, importDialog };
}

test("Mystery searches use one focus ring and dropdowns keep their arrows", async ({ page }) => {
  const { importDialog } = await openMysteryImport(page);
  await importDialog.getByRole("button", { name: "Import Mystery" }).click();
  for (const name of ["Search mysteries", "Search tested answers"]) {
    const input = page.getByRole("textbox", { name });
    await input.focus();
    await expect(input).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(input).toHaveCSS("border-width", "0px");
    await expect(input).toHaveCSS("outline-style", "none");
    await expect(input.locator("..")).toHaveCSS("outline-style", "solid");
  }
  for (const selector of [".mystery-sort-row select", ".mystery-status-row select", ".ai-checker-mode-select"]) {
    await expect(page.locator(selector)).not.toHaveCSS("background-image", "none");
  }
  const checker = page.getByRole("combobox", { name: "Who tests coordinates in the checker for AI prompt" });
  await checker.selectOption("ai");
  await expect(checker).toHaveValue("ai");

  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const username = page.getByPlaceholder("Type at least 2 characters");
  await expect(username).toBeFocused();
  const surface = await page.locator(".share-user-modal").evaluate(el => getComputedStyle(el).backgroundColor);
  await expect(username.locator("..")).toHaveCSS("background-color", surface);
});

test("mystery listing excerpts can be saved as clues without copying the whole description", async ({ page }) => {
  const { origin, owned, listing, payload, importDialog } = await openMysteryImport(page);
  await expect(importDialog).toBeVisible();
  expect(owned.size).toBe(0);
  await importDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(importDialog).toHaveCount(0);
  expect(owned.size).toBe(0);
  await page.goto(`${origin}/mysteries?preview=1#mystery-import=${encodeURIComponent(JSON.stringify(payload))}`);
  await importDialog.getByRole("button", { name: "Import Mystery" }).click();
  const clues = page.locator(".clue-strip");
  await expect(clues).toContainText("Look up");
  await expect(clues).toContainText("Remember the rabbits");
  await expect(clues).not.toContainText("The circus comes to town.");
  await page.getByText("Listing", { exact: true }).click();
  const listingText = page.getByRole("textbox", { name: "Cache listing text" });
  await expect(listingText).toHaveValue(listing);
  const save = page.getByRole("button", { name: "Add selection to clues" });
  await expect(save).toBeDisabled();
  await listingText.click({ clickCount: 3, position: { x: 24, y: 18 } });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(clues).toContainText("Count the hats.");
  await expect(clues).not.toContainText("The circus comes to town.");
  await expect.poll(() => [...owned.values()][0]?.mystery).toMatchObject({
    listingText: listing,
    clues: ["Listing hint:\nLook up", "Remember the rabbits", "Count the hats."]
  });
  await page.reload();
  await expect(clues).toContainText("Count the hats.");
  await expect(clues).toContainText("Remember the rabbits");

  const refreshed = { ...payload, listingText: "The circus returns next year.", clues: [] };
  const saved = [...owned.values()][0];
  owned.set(saved.clientId, { ...saved, revision: saved.revision + 1, mystery: { ...saved.mystery, notes: "Notes edited on another device." } });
  await page.goto(`${origin}/mysteries?refresh=1#mystery-import=${encodeURIComponent(JSON.stringify(refreshed))}`);
  await importDialog.getByRole("button", { name: "Import Mystery" }).click();
  await expect(clues).toContainText("Count the hats.");
  await expect(clues).toContainText("Remember the rabbits");
  await page.getByText("Listing", { exact: true }).click();
  await expect(listingText).toHaveValue(refreshed.listingText);
  await expect.poll(() => owned.get(saved.clientId)?.mystery).toMatchObject({
    listingText: refreshed.listingText, notes: "Notes edited on another device."
  });

  const large = { ...refreshed, listingText: "å".repeat(70 * 1024) };
  await page.goto(`${origin}/mysteries?refresh=2#mystery-import=${encodeURIComponent(JSON.stringify(large))}`);
  await importDialog.getByRole("button", { name: "Import Mystery" }).click();
  await page.getByText("Listing", { exact: true }).click();
  await expect(listingText).toHaveValue(large.listingText);
  await listingText.press("Control+a");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "Clue not saved" })).toBeVisible();
  await expect(clues.getByRole("button")).toHaveCount(4);

  const oversized = { ...large, listingText: "å".repeat(128 * 1024 - 50) };
  await page.goto(`${origin}/mysteries?refresh=3#mystery-import=${encodeURIComponent(JSON.stringify(oversized))}`);
  await expect(page.getByRole("status").filter({ hasText: "too large to save" })).toBeVisible();
  await page.getByText("Listing", { exact: true }).click();
  await expect(listingText).toHaveValue(large.listingText);
});


test("Geocaching helper update banner detects legacy and outdated helpers and clears for the current version", async ({ page, request }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  const scriptResponse = await request.get(`${origin}/mysteries/tampermonkey.user.js`);
  expect(scriptResponse.ok()).toBe(true);
  const script = await scriptResponse.text();
  const latestVersion = script.match(/@version\s+(\S+)/)[1];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/mysteries/owned": { mysteries: [], deletedClientIds: [] },
      "/mysteries/shared": { mysteries: [] },
    };
    await route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[path] ?? {},
    });
  });
  await page.goto(`${origin}/mysteries`);
  const banner = page.getByRole("status", { name: "Geocaching helper update" });
  await expect(page.getByRole("heading", { name: "Mysteries", exact: true })).toBeVisible();
  await expect(banner).toHaveCount(0);
  // The existing released helper reports capabilities but has no version marker.
  await page.evaluate(() => document.documentElement.setAttribute("data-geostats-note-batch-support", "1"));
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Your helper does not report its version");
  await expect(banner.getByRole("link", { name: "Update browser script" })).toHaveAttribute("href", `/mysteries/tampermonkey.user.js?v=${latestVersion}`);
  await page.evaluate(() => document.documentElement.setAttribute("data-geostats-helper-version", "2.8.0"));
  await expect(banner).toContainText("Your helper is version 2.8.0");
  // Only a helper reporting the current installed version clears the notice.
  await page.evaluate((version) => document.documentElement.setAttribute("data-geostats-helper-version", version), latestVersion);
  await expect(banner).toHaveCount(0);
  expect(errors).toEqual([]);
});


test("GSAK download clears the banner despite an older in-flight poll and later poll failures", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  const launchUrl = `gsak://%FF/macro/Geostats-Import?${"a".repeat(64)}`;
  let statusRequests = 0;
  let releaseOldPoll;
  const oldPoll = new Promise((resolve) => { releaseOldPoll = resolve; });
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/collector/gsak/status") {
      statusRequests++;
      if (statusRequests === 2) await oldPoll;
      if (statusRequests > 2) return route.abort();
    }
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/imports": { imports: [] },
      "/collector/gsak/status": { connected: true, lastImportedAt: null, scriptVersion: "1.8", latestScriptVersion: "1.9", updateAvailable: true },
      "/collector/gsak/setup": { fileName: "Geostats-Import.gsk", macro: "# MacVersion = 1.9", scriptVersion: "1.9", launchUrl },
    };
    await route.fulfill({
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
      },
      json: responses[path] ?? {},
    });
  });
  await page.goto(`${origin}/imports`);
  const banner = page.getByRole("status").filter({ hasText: "GSAK import script update available" });
  await expect(banner).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => statusRequests).toBe(2);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download updated script" }).click();
  await download;
  await expect(banner).toHaveCount(0);
  const staleResponse = page.waitForResponse(`${installation.apiUrl}/collector/gsak/status`);
  releaseOldPoll();
  await staleResponse;
  // A later failing poll must also keep the successful download state.
  await expect.poll(() => statusRequests).toBeGreaterThan(2);
  await expect(page.getByRole("button", { name: "Download a new connector" })).toBeEnabled();
  await expect(banner).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Import from GSAK" })).toHaveAttribute("href", launchUrl);
});


test("the Mysteries sidebar link detects an unrecorded legacy helper on first visit and soft-navigates once verified", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/imports": { imports: [] },
      "/collector/gsak/status": { connected: false, lastImportedAt: null, updateAvailable: false },
      "/mysteries/owned": { mysteries: [], deletedClientIds: [] },
      "/mysteries/shared": { mysteries: [] },
    };
    await route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[path] ?? {},
    });
  });

  // First visit with an installed legacy /mysteries*-only helper and no pre-seeded storage flag.
  await page.addInitScript(() => {
    if (location.pathname.startsWith("/mysteries") && !localStorage.getItem("test:disable-legacy-helper")) {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.setAttribute("data-geostats-note-batch-support", "1");
      });
    }
  });
  await page.goto(`${origin}/imports`);
  await expect(page.getByRole("heading", { name: "Import history" })).toBeVisible();
  const navigation = page.waitForEvent("request", (request) => request.isNavigationRequest() && request.url() === `${origin}/mysteries`);
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("link", { name: "Mysteries", exact: true }).click();
  await navigation;
  await expect(page.getByRole("status", { name: "Geocaching helper update" })).toBeVisible();

  // After removing the legacy helper and verifying soft navigation, Field stays on a client transition.
  await page.evaluate(() => {
    localStorage.setItem("test:disable-legacy-helper", "1");
    localStorage.setItem("geostats:mystery-helper:requires-document-nav", "0");
  });
  await page.goto(`${origin}/imports`);
  await expect(page.getByRole("heading", { name: "Import history" })).toBeVisible();
  let hardNavigated = false;
  const onRequest = (request) => {
    if (request.isNavigationRequest() && request.url() === `${origin}/mysteries`) hardNavigated = true;
  };
  page.on("request", onRequest);
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("link", { name: "Mysteries", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/mysteries`);
  expect(hardNavigated).toBe(false);
  page.off("request", onRequest);
});

test("signed-in Travel migrates a browser trip, saves stop order, and downloads GPX", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const trip = {
    id: "browser-trip", name: "Saturday route", mode: "nearby", createdAt: "2026-01-01T00:00:00.000Z",
    radiusKm: 5, origin: { label: "Start", latitude: 59, longitude: 18 },
    caches: [
      { id: "point-one", gcCode: "GCONE", name: "First stop", latitude: 59.01, longitude: 18, cacheType: "Traditional Cache", distanceKm: 1 },
      { id: "point-two", gcCode: "GCTWO", name: "Second stop", latitude: 59.02, longitude: 18, cacheType: null, distanceKm: 2 }
    ]
  };
  const storageKey = `geostats-travel-plans-v3:${encodeURIComponent(installation.apiUrl)}:user-1`;
  await page.addInitScript(({ storageKey, trip }) => {
    if (localStorage.getItem(storageKey) === null) localStorage.setItem(storageKey, JSON.stringify([trip]));
  }, { storageKey, trip });

  let savedPlans = [];
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
      "access-control-allow-headers": "content-type, x-geostats-account-id"
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path === "/travel-plans/migrate" && request.method() === "POST") {
      expect(request.headers()["x-geostats-account-id"]).toBe("user-1");
      const { plans } = request.postDataJSON();
      savedPlans = plans.map((plan) => ({ ...plan, version: 1 }));
      return route.fulfill({ headers, json: { plans: savedPlans } });
    }
    if (path === "/travel-plans/browser-trip" && request.method() === "PUT") {
      const { version, plan } = request.postDataJSON();
      expect(version).toBe(1);
      savedPlans = [{ ...plan, version: 2 }];
      return route.fulfill({ headers, json: { plan: savedPlans[0] } });
    }
    const fixture = {
      "/auth/me": { user: { id: "user-1" } },
      "/profile": { profile: { userId: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/map/travel-pool": { total: 0, found: 0, unfound: 0, poolTruncated: false, types: [] },
      "/mysteries/owned": { mysteries: [], deletedClientIds: [] },
      "/mysteries/shared": { mysteries: [] },
      "/travel-plans": { plans: savedPlans }
    };
    await route.fulfill({ headers, json: fixture[path] ?? {} });
  });

  await page.goto(`${origin}/travel`);
  const browserCard = page.locator("article").filter({ hasText: "This browser" });
  await expect(browserCard.getByRole("link", { name: "First stop" })).toBeVisible();
  await expect(browserCard.getByRole("link", { name: "Route" })).toHaveAttribute("href", /google\.com\/maps/);
  const browserDownload = page.waitForEvent("download");
  await browserCard.getByRole("button", { name: "GPX" }).click();
  expect((await browserDownload).suggestedFilename()).toBe("Saturday-route.gpx");
  await page.getByRole("button", { name: "Review browser trips" }).click();
  await expect(page.getByText("Saturday route · 2 stops", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Move 1 to my account" }).click();
  await expect(page.getByRole("button", { name: "Review browser trips" })).toHaveCount(0);
  await expect(browserCard).toHaveCount(0);
  await page.getByRole("button", { name: "Move Second stop earlier" }).click();
  await expect.poll(() => savedPlans[0]?.caches.map(({ gcCode }) => gcCode)).toEqual(["GCTWO", "GCONE"]);
  await page.reload();
  const savedCard = page.locator("article").filter({ hasText: "Saturday route" });
  await expect(savedCard.getByRole("link", { name: "Second stop" })).toBeVisible();
  const download = page.waitForEvent("download");
  await savedCard.getByRole("button", { name: "GPX" }).click();
  expect((await download).suggestedFilename()).toBe("Saturday-route.gpx");
  expect(errors).toEqual([]);
});

test("file-first review sends the chosen mode and a retry shows its receipt", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let status = null;
  let uploadCount = 0;
  let suggestedMode = "finds";
  let previewUnavailable = false;
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type"
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "POST" && path === "/imports/preview") {
      expect(request.postData()).toContain('filename="renamed.gpx"');
      expect(request.postData()).not.toContain('name="purpose"');
      const json = previewUnavailable
        ? { previewUnavailable: true }
        : { suggestedMode, caches: 1, finds: suggestedMode ? 1 : 0, ownedCaches: 0, skippedWaypoints: 0 };
      return route.fulfill({ headers, json });
    }
    if (request.method() === "POST" && path === "/imports/upload") {
      uploadCount += 1;
      expect(request.postData()).toMatch(/name="purpose"\r\n\r\nhides/);
      status = "FAILED";
      return route.fulfill({ headers, json: { import: { id: "import-1", status } } });
    }
    if (request.method() === "POST" && path === "/imports/import-1/retry") {
      status = "COMPLETED";
      return route.fulfill({ headers, json: { import: { id: "import-1", status } } });
    }
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/admin/access": { isAdmin: false },
      "/collector/gsak/status": { connected: false, lastImportedAt: null },
      "/imports": { imports: status ? [{
        id: "import-1", fileName: "renamed.gpx", source: "MY_HIDES_GPX", status, createdAt: "2026-01-01T00:00:00Z",
        retryable: status === "FAILED", errorMessage: status === "FAILED" ? "Temporary import error" : null,
        receipt: status === "COMPLETED" ? { caches: 1, hides: 1, finds: 0, skippedWaypoints: 0, unmatchedFinds: 0 } : null
      }] : [] }
    };
    await route.fulfill({ headers, json: responses[path] ?? {} });
  });

  await Promise.all([
    page.waitForResponse(`${installation.apiUrl}/imports`),
    page.goto(`${origin}/upload`)
  ]);
  const file = { name: "renamed.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from("<gpx/>") };
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["<gpx/>"], "renamed.gpx", { type: "application/gpx+xml" }));
    document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  const dialog = page.getByRole("dialog", { name: "Review GPX or ZIP" });
  await expect(dialog.getByLabel("What does the file contain?")).toHaveValue("finds");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(uploadCount).toBe(0);
  suggestedMode = null;

  await page.getByLabel("GPX or ZIP file").setInputFiles(file);
  await expect(page.getByText("1 cache · 0 verified finds · 0 you own")).toBeVisible();
  await expect(page.getByRole("button", { name: "Queue import" })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(uploadCount).toBe(0);
  previewUnavailable = true;
  await page.getByLabel("GPX or ZIP file").setInputFiles(file);
  await expect(page.getByText("A preview is unavailable. Choose an import type to continue.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Queue import" })).toBeDisabled();
  await page.getByLabel("What does the file contain?").selectOption("hides");
  await page.getByRole("button", { name: "Queue import" }).click();
  await expect(page.getByText("The import could not queue.", { exact: false })).toBeVisible();
  expect(uploadCount).toBe(1);
  await page.getByRole("link", { name: "View import history" }).click();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("1 cache · 0 finds · 1 hide", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("command palette keeps focus inside the modal and restores it on close", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  await page.route(`${installation.apiUrl}/**`, (route) => {
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/collector/gsak/status": { connected: false, updateAvailable: false }
    };
    return route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[new URL(route.request().url()).pathname] ?? {}
    });
  });
  await page.goto(`${origin}/imports`);
  await expect(page.getByRole("heading", { name: "Import history" })).toBeVisible();
  const trigger = page.getByRole("button", { name: "Open command palette" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Quick command palette" });
  const input = dialog.getByRole("textbox");
  await expect(input).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  // Native dialogs may briefly put focus on the browser chrome when cycling.
  expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest("dialog")))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("cache navigation clears old details while the next cache loads", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  let releaseSecond;
  const secondCache = new Promise((resolve) => { releaseSecond = resolve; });
  const detail = (gcCode, name) => ({
    gcCode, cache: { gcCode, name, latitude: null, longitude: null },
    find: null, hide: null, mystery: null, friendsWhoFound: [], trackables: []
  });
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/stats/cache/GCSECOND") await secondCache;
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/stats/cache/GCFIRST": detail("GCFIRST", "First cache"),
      "/stats/cache/GCSECOND": detail("GCSECOND", "Second cache")
    };
    await route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[path] ?? {}
    });
  });
  try {
    await page.goto(`${origin}/cache/GCFIRST`);
    await expect(page.getByRole("heading", { name: "First cache" })).toBeVisible();
    await expect(page.getByText("Coordinates unavailable")).toBeVisible();

    await page.getByRole("button", { name: "Open command palette" }).click();
    const palette = page.getByRole("dialog", { name: "Quick command palette" });
    await palette.getByRole("textbox").fill("GCSECOND");
    await palette.getByRole("button", { name: "Open GCSECOND" }).click();

    await expect(page.getByRole("heading", { name: "GCSECOND", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "First cache" })).toHaveCount(0);
    releaseSecond();
    await expect(page.getByRole("heading", { name: "Second cache" })).toBeVisible();
  } finally {
    releaseSecond();
  }
});

test("archived goals leave the active list and failed saves keep the draft title", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  let goal = {
    id: "goal-1", title: "Find more caches", kind: "YEARLY_FINDS", target: 200,
    current: 10, remaining: 190, percent: 5, completed: false, archived: false, config: {}
  };
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const headers = {
      "access-control-allow-origin": origin, "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS", "access-control-allow-headers": "content-type"
    };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path === "/goals/goal-1" && method === "PATCH") {
      goal = { ...goal, ...route.request().postDataJSON() };
      return route.fulfill({ headers, json: { goal } });
    }
    if (path === "/goals" && method === "POST") {
      return route.fulfill({ status: 503, headers, json: { message: "Goal save unavailable" } });
    }
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/goals": { goals: [goal], cacheTypes: [] }
    };
    return route.fulfill({ headers, json: responses[path] ?? {} });
  });
  await page.goto(`${origin}/goals`);
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No active goals" })).toBeVisible();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Archived goals" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Archive", exact: true })).toBeVisible();

  const title = page.getByRole("textbox", { name: "Goal title" });
  await title.fill("Keep this draft");
  await page.getByRole("button", { name: "Add goal", exact: true }).click();
  await expect(page.getByText("Goal save unavailable")).toBeVisible();
  await expect(title).toHaveValue("Keep this draft");
});

test("dropping a GPX file opens the import dialog over the map cache drawer", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  await page.route("https://tiles.openfreemap.org/styles/dark", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { version: 8, glyphs: "https://example.invalid/{fontstack}/{range}.pbf", sources: {}, layers: [] }
    })
  );
  await page.route(`${installation.apiUrl}/**`, (route) => {
    const point = {
      id: "cache-1", gcCode: "GCDROP", name: "Test marker", cacheType: "Traditional Cache",
      longitude: 15.5869, latitude: 56.1612
    };
    const empty = { points: [], totalCount: 0, snapshot: "fixture", snapshotRevision: "1" };
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/map/caches": { ...empty, points: [point], totalCount: 1 },
      "/map/hides": empty,
      "/map/mysteries": empty,
      "/stats/cache/GCDROP": { gcCode: point.gcCode, cache: point, friendsWhoFound: [], trackables: [] },
      "/imports/preview": { suggestedMode: "finds", caches: 1, finds: 1, ownedCaches: 0, skippedWaypoints: 0 }
    };
    return route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[new URL(route.request().url()).pathname] ?? {}
    });
  });
  await page.goto(`${origin}/map`);
  await expect(page.getByText("1 point shown")).toBeVisible();
  const canvas = page.locator(".maplibregl-canvas");
  await canvas.scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    await canvas.hover();
    return canvas.evaluate((element) => element.style.cursor);
  }, { timeout: 10_000 }).toBe("pointer");
  await canvas.click();
  const drawer = page.getByRole("dialog", { name: "Cache details for GCDROP" });
  await expect(drawer.getByRole("heading", { name: "Test marker" })).toBeVisible();

  await drawer.evaluate((element) => {
    const files = new DataTransfer();
    files.items.add(new File(["<gpx/>"], "my-finds.gpx", { type: "application/gpx+xml" }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: files }));
  });
  const prompt = page.getByRole("dialog", { name: "Review GPX or ZIP" });
  await expect(prompt.getByText("my-finds.gpx")).toBeVisible();
  const purpose = prompt.getByRole("combobox", { name: "What does the file contain?" });
  await expect(purpose).toBeFocused();
  await purpose.selectOption("hides");
  await page.keyboard.press("Escape");
  await expect(prompt).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "Close cache inspector" })).toBeFocused();
});

test("mobile dashboard drills into the logbook and opens a statistics report", async ({ page }) => {
  const { port, apiUrl } = installations[0];
  const origin = "http://127.0.0.1:" + port;
  const find = { id: "1", name: "Ridge", gcCode: "GC1234", cacheType: "Traditional Cache", foundDate: "2025-12-10" };
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route(apiUrl + "/**", route => {
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/stats/summary": { stats: {
        totalFinds: 1, cacheTypes: [{ key: find.cacheType, count: 1 }],
        findsByMonth: [{ key: "2025-12", count: 1 }], countryBadges: []
      } },
      "/stats/finds": {
        finds: [find], total: 1, offset: 0, hasMore: false,
        facets: { cacheTypes: [find.cacheType], countries: [], years: ["2025"] }
      }
    };
    return route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[new URL(route.request().url()).pathname] ?? {}
    });
  });
  await page.goto(origin + "/dashboard");
  await page.getByLabel("Activity period").selectOption("2025");
  await page.getByRole("button", { name: /Dec 2025, 1 find/ }).click();
  await expect(page.getByText("Dec 2025 · 1 find")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open 2025 logbook" })).toHaveAttribute("href", "/logbook?year=2025");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.getByRole("link", { name: /Traditional/ }).click();
  await expect(page.getByRole("heading", { name: "Ridge" })).toBeVisible();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Cache type", exact: true })).toHaveValue(find.cacheType);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(origin + "/logbook");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Statistics", exact: true }).click();
  await page.getByRole("link", { name: "Difficulty & terrain" }).click();
  await expect(page.getByRole("heading", { name: "Difficulty / Terrain" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Difficulty / Terrain" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox", { name: "Search pages and finds" }).fill("dashboard");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("dashboard separates missing history from a failed summary and retries in place", async ({ page }) => {
  const { port, apiUrl } = installations[0];
  const origin = "http://127.0.0.1:" + port;
  let unavailable = true;
  await page.route(apiUrl + "/**", route => {
    const path = new URL(route.request().url()).pathname;
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/stats/summary": { stats: { totalFinds: 0, countryBadges: [] } },
      "/stats/finds": { finds: [] }
    };
    return route.fulfill({
      status: unavailable && path === "/stats/summary" ? 503 : 200,
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[path] ?? {}
    });
  });
  await page.goto(origin + "/dashboard");
  await expect(page.getByText("Couldn’t load your statistics.", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Start your logbook" })).toHaveCount(0);
  unavailable = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Start your logbook" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Choose a file" })).toHaveAttribute("href", "/upload");
});

test("incomplete listings use real find years and skip missing GPX coordinates", async ({ page }) => {
  const { port, apiUrl } = installations[0];
  const origin = "http://127.0.0.1:" + port;
  const find = { id: "1", name: "GC1234", gcCode: "GC1234", cacheType: null, foundDate: "2025-12-10", latitude: 0, longitude: 0 };
  await page.route(apiUrl + "/**", route => {
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/stats/summary": { stats: {
        totalFinds: 1, cacheTypes: [{ key: "Unknown", count: 1 }], countries: [{ key: "Unknown", count: 1 }],
        findsByYear: [{ key: "2025", count: 1 }], findsByMonth: [{ key: "2025-12", count: 1 }], countryBadges: []
      } },
      "/stats/finds": { finds: [find], total: 1, offset: 0, hasMore: false, facets: { cacheTypes: [], countries: [], years: ["2025"] } }
    };
    return route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[new URL(route.request().url()).pathname] ?? {}
    });
  });
  await page.goto(origin + "/dashboard");
  await expect(page.getByRole("heading", { name: "Finds by year" })).toBeVisible();
  await page.getByRole("link", { name: "2025 1" }).click();
  await expect(page.getByText(/GPX excludes/)).toBeVisible();
  await expect(page.getByRole("button", { name: /GPX \(this page\)/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: /CSV \(this page\)/ })).toBeEnabled();
});

test("mobile menu closes when Admin is already the current page", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(`${installation.apiUrl}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/admin/access": { isAdmin: true },
      "/imports": { imports: [] }
    };
    await route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      status: responses[path] ? 200 : 403,
      json: responses[path] ?? { error: "Unavailable" }
    });
  });
  await page.goto(`${origin}/admin`);
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await menu.getByRole("link", { name: "Admin", exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(`${origin}/admin`);
});

test("Field Kit opens the file picker without widening the page", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  await page.route(`${installation.apiUrl}/**`, (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: { user: { id: "user-1" }, profile: { userId: "user-1" }, imports: [], isAdmin: false }
    })
  );
  await page.goto(`${origin}/field-kit`);
  const preview = page.getByRole("button", { name: "Preview GPX or CSV" });
  await expect(preview).toBeVisible();
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  const chooser = page.waitForEvent("filechooser");
  await preview.click();
  expect(await (await chooser).element().getAttribute("accept")).toBe(".gpx,.csv");
});

test("statistics keeps country and region when switching reports", async ({ page }) => {
  const { port, apiUrl } = installations[0];
  const origin = `http://127.0.0.1:${port}`;
  const requests = [];
  await page.route(apiUrl + "/**", (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const responses = {
      "/profile": { profile: { userId: "user-1" } },
      "/auth/me": { user: { id: "user-1" } },
      "/imports": { imports: [] },
      "/stats/summary": { stats: { totalFinds: 1 } }
    };
    if (pathname === "/stats/extreme-caches") {
      const selectedCountry = searchParams.get("country");
      requests.push(searchParams.toString());
      responses[pathname] = {
        countries: ["Norway", "Sweden"],
        selectedCountry,
        referenceRegions: selectedCountry === "Sweden" ? ["Skåne"] : []
      };
    }
    return route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[pathname] ?? {}
    });
  });
  await page.goto(origin + "/stats#ratings");
  await expect(page.getByRole("heading", { name: "Difficulty / Terrain" })).toBeVisible();
  expect(requests).toEqual([]);
  const places = page.getByRole("link", { name: "Distance & extremes" });
  await places.click();
  const country = page.getByRole("combobox", { name: "Country", exact: true });
  const region = page.getByRole("combobox", { name: "Region", exact: true });
  await country.selectOption("Sweden");
  await region.selectOption("Skåne");
  await expect.poll(() => requests.length).toBe(3);
  await page.getByRole("link", { name: "Difficulty & terrain" }).click();
  await expect(country).toBeHidden();
  await page.goBack();
  await expect(country).toHaveValue("Sweden");
  await expect(region).toHaveValue("Skåne");
  expect(requests).toEqual(["", "country=Sweden", "country=Sweden&region=Sk%C3%A5ne"]);
});

test("multi-file review confirms staged bytes once and skips the next file", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  const posts = [];
  let preview = 0;
  await page.route(`${installation.apiUrl}/**`, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = {
      "access-control-allow-origin": origin, "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type"
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "POST") posts.push(path);
    if (path === "/imports/preview") {
      expect(request.postData()).toContain('name="stage"');
      return route.fulfill({ headers, json: {
        previewId: String(++preview), suggestedMode: "finds", caches: 2, finds: 2, skippedWaypoints: 0, ownedCaches: null,
        comparison: { added: 1, changed: 0, unchanged: 1, incomplete: 0 }
      } });
    }
    if (path.endsWith("/confirm")) {
      expect(request.postData()).not.toContain("filename=");
      return route.fulfill({ headers, json: { import: { id: "1", status: "QUEUED" } } });
    }
    const responses = {
      "/profile": { profile: { userId: "user-1" } }, "/admin/access": { isAdmin: false },
      "/collector/gsak/status": { connected: false }, "/imports": { imports: [] }
    };
    return route.fulfill({ headers, json: responses[path] ?? {} });
  });
  await page.goto(`${origin}/upload`);
  await page.getByLabel("GPX or ZIP file").setInputFiles(["one.gpx", "two.gpx", "three.gpx"].map(name => ({
    name, mimeType: "application/gpx+xml", buffer: Buffer.from("<gpx/>")
  })));
  await expect(page.getByText("2 more to review")).toBeVisible();
  await expect(page.getByText(/1 new · 0 updated · 1 unchanged/)).toBeVisible();
  await page.getByRole("button", { name: "Queue import" }).click();
  await expect(page.getByText("two.gpx", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Queue import" })).toBeEnabled();
  await page.getByRole("button", { name: "Skip file" }).click();
  await expect(page.getByText("three.gpx", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Queue import" })).toBeEnabled();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(() => posts.filter(path => path.endsWith("/discard")).sort()).toEqual(["/imports/2/discard", "/imports/3/discard"]);
  expect(posts.filter(path => path.endsWith("/confirm") || path.endsWith("/upload"))).toEqual(["/imports/1/confirm"]);
});

test("outings uses local dates, shows trip and annual details and redeems imported finds", async ({page})=>{
  const installation=installations[0];
  const origin=`http://127.0.0.1:${installation.port}`;
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route(installation.apiUrl+"/**",route=>{
    const point={id:"p",gcCode:"GC123",name:"Private place",latitude:56,longitude:15,foundDate:"2024-02-29",foundAt:"2024-02-28T23:10:00Z",hiddenDate:"2020-03-01",difficulty:4,terrain:1,cacheType:"Traditional Cache"};
    const responses={
      "/profile":{profile:{userId:"one"}},"/auth/me":{user:{id:"one"}},"/imports":{imports:[]},
      "/map/caches":{points:[point],totalCount:1,snapshot:"fixture",snapshotRevision:"1"},
      "/map/unfound":{points:[]},"/travel-plans":{plans:[]},
      "/field":[{id:"1",day:"2024-02-25",kind:"DNF",title:"GC123",note:"Try again"}]
    };
    return route.fulfill({headers:{"access-control-allow-origin":origin,"access-control-allow-credentials":"true","access-control-allow-headers":"Content-Type, X-Geostats-Account-Id"},json:responses[new URL(route.request().url()).pathname]??{}});
  });
  await page.goto(origin+"/outings");
  const filled = page.getByTitle("02-29 · 1 find");
  const gap = page.getByTitle("02-28 · 0 finds");
  await expect(filled).toHaveAttribute("href", "/logbook?foundMonthDay=02-29");
  await expect(gap).toHaveAttribute("href", "/travel");
  for (const theme of ["dark", "light"]) {
    if (theme === "light") await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(filled).toHaveCSS("font-weight", "700");
    await expect(filled).toHaveCSS("background-color", await page.locator('.field-days-key [data-filled="true"]').evaluate(el => getComputedStyle(el).backgroundColor));
    await expect(filled).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(gap).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(gap).not.toHaveCSS("box-shadow", "none");
  }
  await page.getByRole("button",{name:"Journal",exact:true}).click();
  await expect(page.getByText(/longest wait 4 days/)).toBeVisible();
  for (const tab of ["Trips", "Year in review"]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await expect(page.getByLabel("Hide map and cache details")).toHaveCount(0);
    await expect(page.getByText("Oldest cache", { exact: true })).toBeVisible();
    await expect(page.getByText("Placed 2020-03-01")).toBeVisible();
    await expect(page.getByText("Difficulty 4 of 5")).toBeVisible();
    await expect(page.locator(".outing-milestones li").filter({ hasText: "#1" }).getByRole("link", { name: "GC123" })).toHaveAttribute("href", "/cache/GC123");
    await expect(page.getByRole("button", { name: "Play finds" })).toBeVisible();
    await expect(page.locator(".outing .maplibregl-canvas")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Find timeline" })).toBeVisible();
    await expect(page.getByRole("link", { name: "GC123 Private place" })).toBeVisible();
  }
  await expect(page.getByText("2024 in review")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByText("New countries", { exact: true })).toBeVisible();
  expect(await page.locator(".outing-report").evaluateAll(sections =>
    sections.every(section => section.scrollWidth <= section.clientWidth && section.getBoundingClientRect().right <= innerWidth)
  )).toBe(true);
  const [file]=await Promise.all([page.waitForEvent("download"),page.getByText("Save summary PNG").click()]);
  expect(file.suggestedFilename()).toBe("geostats-recap.png");
  expect(errors).toEqual([]);
});

test("offline launch opens a local GPX with no server session", async ({ page, context }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  await page.route(installation.apiUrl + "/**", route => {
    const path = new URL(route.request().url()).pathname;
    const responses = {
      "/profile": { profile: { userId: "one" } },
      "/imports": { imports: [] },
      "/goals": { goals: [], cacheTypes: [] }
    };
    return route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[path] ?? {}
    });
  });
  await page.goto(origin + "/goals");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  await page.goto(origin + "/dashboard");
  await expect(page.getByRole("heading", { name: /Offline trips/ })).toBeVisible();
  await page.getByLabel("Trip GPX").setInputFiles({
    name: "test.gpx",
    mimeType: "application/gpx+xml",
    buffer: Buffer.from('<gpx xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="56" lon="15"><name>GCLOCAL</name></wpt></gpx>')
  });
  await page.getByRole("checkbox", { name: /GCLOCAL/ }).check();
  await expect(page.getByRole("checkbox")).toBeChecked();
});

test("saving a map search restores the filter after reload", async ({ page }) => {
  const installation = installations[0];
  const origin = `http://127.0.0.1:${installation.port}`;
  await page.route(installation.apiUrl + "/**", route => {
    const empty = { points: [], totalCount: 0, snapshot: "fixture", snapshotRevision: "1" };
    const responses = {
      "/profile": { profile: { userId: "map-owner" } }, "/imports": { imports: [] },
      "/map/caches": empty, "/map/hides": empty, "/map/mysteries": empty
    };
    return route.fulfill({
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
      json: responses[new URL(route.request().url()).pathname] ?? {}
    });
  });
  await page.goto(origin + "/map");
  await page.getByText(/Saved searches & areas/).click();
  const search = page.getByPlaceholder("Search by name or GC code");
  await search.fill("GC123");
  await page.getByLabel("Search name").fill("Weekend");
  await page.getByRole("button", { name: "Save view on device" }).click();
  await page.reload();
  await page.getByText(/Saved searches & areas/).click();
  await page.getByRole("button", { name: "Weekend" }).click();
  await expect(search).toHaveValue("GC123");
});

test("cache library reviews visible coordinates and compares route coverage", async ({ page }) => {
  const errors = []; page.on("pageerror",error=>errors.push(error.message));
  const installation = installations[0];
  const origin = "http://127.0.0.1:" + installation.port;
  const item = { gcCode: "GCABC", name: "Northern stop", latitude: 64, longitude: 18 };
  const entry = { ...item, id:"stop", country:"Sweden", state:"Active", updatedAt:new Date().toISOString(), logs:[], attributes:[], cacheType:"Traditional Cache", distanceKm:0.2, found:false, source:"imported" };
  const drive = {
    mode:"route", radiusKm:2, recommendations:[entry], origin:{label:"Malmö",latitude:55.6,longitude:13},
    destination:{label:"Kiruna",latitude:67.85,longitude:20.2}, route:{distanceMeters:1850000,durationSeconds:75000},
    coverage:{matches:1,unfound:1,dt:0,jasmer:0,counties:0,solved:0,score:1,sections:[{start:0,end:40,latitude:56,longitude:13,radius:22,matches:1,recent:1}]},
    importedCacheCount:1,mysteryCacheCount:0,line:[[13,55.6],[18,64],[20.2,67.85]]
  };
  const extra = { ...item, gcCode:"GCDEF", name:"New stop" };
  let saved=false, addedAlongRoute=false;
  await page.context().route(installation.apiUrl+"/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    const headers={"access-control-allow-origin":origin,"access-control-allow-credentials":"true","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"content-type, x-geostats-account-id"};
    if(req.method()==="OPTIONS")return route.fulfill({headers,status:204});
    if(path==="/library/capture"){
      expect(req.postDataJSON()).toEqual({caches:[saved ? extra : item]});
      addedAlongRoute = saved;
      expect(req.headers()["x-geostats-account-id"]).toBe("user-1");
      saved=true;
    }
    if(path==="/map/travel-search")expect(req.postDataJSON().compare).toBe(true);
    const fixture={
      "/auth/me":{user:{id:"user-1"}},"/admin/access":{isAdmin:false},"/profile":{profile:{userId:"user-1"}},
      "/library":{caches:saved?[entry]:[],after:null},"/library/capture":{added:1,existing:0},
      "/map/place-suggestions":{suggestions:[]},"/map/travel-pool":{total:1,found:0,unfound:1,types:[]},"/mysteries/owned":{mysteries:[],deletedClientIds:[]},
      "/travel-plans":{plans:[]},"/map/travel-search":path === "/map/travel-search" ? {
        ...drive, recommendations: req.postDataJSON().locks.includes(item.gcCode) ? [entry] : [],
        alternatives:[{...drive,recommendations:addedAlongRoute ? [entry,{...entry,...extra,id:"extra"}] : [entry],line:[[13,55.6],[18.01,64],[20.2,67.85]],route:{distanceMeters:1900000,durationSeconds:80000}}]
      } : undefined
    };
    return route.fulfill({headers,json:fixture[path]??{}});
  });
  await page.goto(origin+"/library#capture="+encodeURIComponent(JSON.stringify([{...item,notes:"do not send"},{gcCode:"GCCODE",name:"Code only"}])));
  const importLink = page.getByRole("link", { name: "Import GPX or Pocket Queries" });
  await expect(importLink).toHaveAttribute("href", "/upload?purpose=travel#travel-cache-import");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await expect.poll(() => importLink.evaluate(link => {
      const style = getComputedStyle(link);
      function luminance(color) {
        const [r, g, b] = color.match(/[0-9]+/g).map(Number).map(n => n / 255)
          .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const text = luminance(style.color);
      const background = luminance(style.backgroundColor);
      return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    })).toBeGreaterThanOrEqual(4.5);
  }
  await page.getByRole("button",{name:"Add 1 to library"}).click();
  await expect(page.getByText("1 added",{exact:false})).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await expect(page.getByText("Northern stop",{exact:true})).toBeVisible();
  await page.goto(origin+"/travel");
  await page.getByRole("button",{name:/Along a route/}).click();
  await page.getByPlaceholder("Starting town or address").fill("Malmö");
  await page.getByPlaceholder("Destination town or address").fill("Kiruna");
  await page.getByRole("button",{name:"Find caches",exact:true}).click();
  await page.getByRole("button",{name:/Choose route/}).click();
  await expect(page.getByRole("link",{name:/Open section on Geocaching/})).toHaveAttribute("href","https://www.geocaching.com/play/map?lat=56&lng=13&zoom=10");
  await page.getByPlaceholder("Saturday cache run").fill("My drive");
  const stops = page.locator(".travel-recommendation-list label");
  await stops.first().getByRole("checkbox").uncheck();
  const library = await page.context().newPage();
  await library.goto(origin+"/library#capture="+encodeURIComponent(JSON.stringify([extra])));
  await library.getByRole("button",{name:"Add 1 to library"}).click();
  await expect(stops).toHaveCount(2);
  await library.close();
  await expect(stops.first().getByRole("checkbox")).not.toBeChecked();
  await expect(stops.last().getByRole("checkbox")).toBeChecked();
  await expect(page.getByPlaceholder("Saturday cache run")).toHaveValue("My drive");
  await page.getByText(/Route coverage ·/).click();
  await page.getByRole("checkbox",{name:"Reviewed"}).check();
  await expect(page.getByText(/1 of 1 sections with matches · 1 reviewed/)).toBeVisible();
  await stops.first().getByRole("button",{name:"Lock stop"}).click();
  await expect(page.getByText("GCABC · Locked",{exact:false})).toBeVisible();
  const refresh = page.waitForRequest(req => req.method()==="POST" && req.url().endsWith("/map/travel-search"));
  await page.getByRole("button",{name:/Choose route/}).click();
  expect((await refresh).postDataJSON().locks).toEqual(["GCABC"]);
  await expect(page.locator(".chosen-drive h3")).toHaveText("1850 km · 20 h 50 min");
  const lockedStop = page.locator(".travel-recommendation-list label").filter({ hasText: item.gcCode });
  await expect(lockedStop.getByRole("button", { name: "Unlock", exact: true })).toBeVisible();
  await expect(lockedStop.getByRole("checkbox")).toBeChecked();
  await expect(lockedStop.getByRole("checkbox")).toBeDisabled();
  expect(errors).toEqual([]);
});

test("Scratch Map clears the selected country when returning to an overview", async ({ page }) => {
  const { port, apiUrl } = installations[0];
  const origin = `http://127.0.0.1:${port}`;
  await page.route("https://tile.openstreetmap.org/**", route => route.abort());
  await page.route("**/countries.geojson", route => route.fulfill({
    headers: { "access-control-allow-origin": "*" },
    json: { type: "FeatureCollection", features: [{
      type: "Feature", properties: { name: "Greece" },
      geometry: { type: "Polygon", coordinates: [[[21, 37], [24, 37], [24, 40], [21, 40], [21, 37]]] },
    }] },
  }));
  await page.route(apiUrl + "/**", route => {
    const responses = {
      "/profile": { profile: { userId: "one" } },
      "/imports": { imports: [] },
      "/map/caches": { points: [] },
      "/map/scratch": {
        totalFinds: 1, continents: [{ name: "Europe", count: 1 }],
        countries: [{ name: "Greece", continent: "Europe", count: 1 }],
      },
    };
    return route.fulfill({
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type",
      },
      json: responses[new URL(route.request().url()).pathname] ?? {},
    });
  });
  await page.goto(origin + "/scratch");
  const greece = page.getByRole("button", { name: /Greece/ });
  for (const view of ["Europe", "World"]) {
    await greece.click();
    await expect(greece).toHaveClass(/active/);
    const overview = page.getByRole("button", { name: view, exact: true });
    await overview.click();
    await expect(overview).toHaveClass(/active/);
    await expect(page.locator(".scratch-country-list .active")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Select a country" })).toBeVisible();
  }
});

test("route Pocket Query carries selected geometry to the upload and fills only on request", async ({page,context}) => {
  const installation = installations[0];
  const origin = "http://127.0.0.1:" + installation.port;
  const foundStop = {
    id:"found-stop", gcCode:"GCSALA", name:"Return visit", latitude:58, longitude:14.5,
    cacheType:"Traditional Cache", distanceKm:0.1, found:true, source:"imported"
  };
  const routeResult = {
    mode:"route", radiusKm:5, recommendations:[], origin:{label:"A & B",latitude:55.6,longitude:13},
    destination:{label:"Sala",latitude:59.9,longitude:16.5}, route:{distanceMeters:610000,durationSeconds:25000},
    coverage:{matches:0,unfound:0,dt:0,jasmer:0,counties:0,solved:0,score:0,sections:[]},
    importedCacheCount:0,mysteryCacheCount:0,line:[[13,55.6],[14.5,58],[16.5,59.9]]
  };
  let uploads = 0, checks = 0;
  const searches = [];
  const activeSearch = Promise.withResolvers();
  const finishSearch = Promise.withResolvers();
  await context.route(installation.apiUrl+"/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    const headers={"access-control-allow-origin":origin,"access-control-allow-credentials":"true","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"content-type, x-geostats-account-id"};
    if(req.method()==="OPTIONS")return route.fulfill({headers,status:204});
    if (path === "/map/travel-search") {
      searches.push(req.postDataJSON());
      if (searches.length === 2) {
        activeSearch.resolve();
        await finishSearch.promise;
      }
    }
    if (path === "/imports/job1" && checks === 1) await activeSearch.promise;
    if (path === "/imports/upload") {
      expect(req.headers()["x-geostats-account-id"]).toBe("user-1");
      expect(req.postData()).toContain("cache-list");
      expect(req.postData()).toContain("<gpx");
      expect(req.postData()).not.toContain("private-download");
      uploads++;
    }
    const fixture={
      "/imports/upload":{import:{id:"job1",status:"QUEUED"}},
      "/imports/job1":{import:{status:path==="/imports/job1" && ++checks===1?"PROCESSING":"COMPLETED"}},
      "/auth/me":{user:{id:"user-1"}},"/admin/access":{isAdmin:false},"/profile":{profile:{userId:"user-1"}},
      "/map/place-suggestions":{suggestions:[]},"/map/travel-pool":checks >= 2
        ? {total:1,found:0,unfound:1,types:[{name:"Traditional Cache",count:1}]}
        : {total:0,found:0,unfound:0,types:[]},"/mysteries/owned":{mysteries:[],deletedClientIds:[]},
      "/travel-plans":{plans:[]},"/map/travel-search":{
        ...routeResult,
        recommendations:searches.at(-1)?.includeFound ? [foundStop] : [],
        line: searches.length === 3 ? [[13,55.6],[14.501,58],[16.5,59.9]] : routeResult.line
      }
    };
    return route.fulfill({headers,json:fixture[path]??{}});
  });
  await page.goto(origin+"/travel");
  await page.getByRole("button",{name:/Along a route/}).click();
  await page.getByPlaceholder("Starting town or address").fill("A & B");
  await page.getByPlaceholder("Destination town or address").fill("Sala");
  await page.getByText("Via towns, overnight stops and road preferences").click();
  await page.getByRole("checkbox",{name:"Avoid ferries"}).check();
  await page.getByRole("checkbox",{name:"Include caches I have already found"}).check();
  await page.getByRole("button",{name:"Find caches",exact:true}).click();
  await page.getByRole("button",{name:"Lock stop"}).click();
  const launch = page.getByRole("button",{name:"Create Pocket Query"});
  await launch.click();
  await expect(page.getByText(/Install or update the browser helper and reload/)).toBeVisible();
  const source = await (await page.request.get(origin+"/mysteries/tampermonkey.user.js")).text();
  async function install(tab, values) {
    await tab.evaluate(storage=>{
      window.values = storage;
      window.GM_getValue = (k,d) => storage[k] ?? d;
      window.GM_setValue = (k,v) => storage[k]=v;
      window.GM_listValues = () => Object.keys(storage);
      window.GM_deleteValue = k => delete storage[k];
    },values);
    await tab.addScriptTag({content:source});
  }
  await install(page,{});
  await context.route("https://www.geocaching.com/**", route=>route.fulfill({contentType:"text/html",body:
    route.request().url().includes("/my/") ? '<main>Routes</main>' :
    `<form><label>Query Name<input type="text"></label><label>Is Enabled<input type="checkbox"></label>
     <label>I haven't found<input type="checkbox" checked></label>
     <select aria-label="Search Radius"><option>1 mi</option><option>5 km</option></select>
     <select aria-label="Format"><option>LOC</option><option>GPX</option></select>
     <input type="email" value="keep@example.org"></form>`}));
  const opened = context.waitForEvent("page");
  await launch.click();
  const tab = await opened;
  await tab.waitForLoadState();
  const values = await page.evaluate(()=>window.values);
  await install(tab,values);
  await tab.evaluate(() => {
    document.querySelector("main").innerHTML = '<input type="file" id="ctl00_ContentBody_uxGPXFile">';
  });
  const kml = await tab.locator("input").evaluate(input=>input.files[0].text());
  expect(kml).toContain("13,55.6 14.5,58 16.5,59.9");
  expect(kml).toContain("A &amp; B to Sala");
  await tab.goto("https://www.geocaching.com/pocket/gcquery.aspx");
  await install(tab,values);
  await expect(tab.getByLabel("Query Name")).toHaveValue("");
  await tab.getByRole("button",{name:"Fill query settings"}).click();
  const queryName = await tab.getByLabel("Query Name").inputValue();
  expect(queryName).toMatch(/^GS-[0-9a-f]{8} A & B to Sala$/);
  await expect(tab.getByLabel("Is Enabled")).toBeChecked();
  await expect(tab.getByLabel("I haven't found")).not.toBeChecked();
  await expect(tab.getByLabel("Search Radius")).toHaveValue("5 km");
  await expect(tab.getByLabel("Format")).toHaveValue("GPX");
  await expect(tab.locator("input[type=email]")).toHaveValue("keep@example.org");
  await tab.evaluate(() => {
    document.querySelector("form").innerHTML = `
      <input type="text" aria-label="Query Name">
      <input type="range" min="1" max="10" value="2" aria-label="Search Radius (km)">
      <label>GPX<input type="radio" name="format"></label>
      <select aria-label="Cache Type"><option>Mystery Cache</option><option>All types</option></select>
      <input type="number" aria-label="Search Radius (mi)" value="3">`;
  });
  await tab.getByRole("button",{name:"Fill query settings"}).click();
  await expect(tab.getByLabel("GPX")).toBeChecked();
  await expect(tab.getByLabel("Cache Type")).toHaveValue("All types");
  await expect(tab.getByLabel("Search Radius (km)")).toHaveValue("5");
  await expect(tab.getByLabel("Search Radius (mi)")).toHaveValue("3");
  await tab.getByRole("button",{name:"Dismiss"}).click();
  const pending = await tab.evaluate(()=>window.values);
  expect(Object.keys(pending)).toHaveLength(1);
  await expect(page.getByRole("heading",{name:"Pending Pocket Queries"})).toBeVisible();
  await page.close();
  await tab.goto("https://www.geocaching.com/pocket/");
  await tab.setContent(`<div id="DownloadablePQs"><table><tr><td>Other query</td><td><a href="/pocket/download.aspx?other">Other</a></td></tr>
      <tr><td id="name"></td><td><a href="/pocket/download.aspx?private-download">Download</a></td></tr></table></div>`);
  await tab.locator("#name").evaluate((cell,name)=>cell.textContent=name,queryName);
  let downloads = 0;
  await tab.route("**/pocket/download.aspx*",route=>{
    downloads++;
    return route.fulfill({contentType:"application/gpx+xml",body:'<gpx version="1.0"></gpx>'});
  });
  await install(tab,pending);
  const button = tab.getByRole("button",{name:"Import into Geostats"});
  await expect(button).toHaveCount(1);
  expect(downloads).toBe(0);
  const openedTravel = context.waitForEvent("page");
  await button.click();
  const travel = await openedTravel;
  await expect(travel.getByText(/Waiting for Geostats to finish importing/)).toBeVisible();
  expect(uploads).toBe(1);
  // Finish the import while a different drive is still being calculated.
  await travel.getByRole("button",{name:/Along a route/}).click();
  await travel.getByPlaceholder("Starting town or address").fill("Malmö");
  await travel.getByPlaceholder("Destination town or address").fill("Kiruna");
  await travel.getByRole("button",{name:"Find caches",exact:true}).click();
  await expect(travel.getByText(/Imported GS-.*into your cache library/)).toBeVisible({timeout:10000});
  await expect(travel.getByRole("option",{name:"Traditional Cache"})).toHaveCount(1);
  expect(searches).toHaveLength(2);
  finishSearch.resolve();
  await expect(travel.getByPlaceholder("Destination town or address")).toHaveValue("Sala",{timeout:12000});
  await expect(travel.getByRole("button",{name:"Create Pocket Query"})).toBeVisible();
  await expect(travel.getByRole("heading",{name:"Pending Pocket Queries"})).toHaveCount(0);
  await expect.poll(()=>searches.length).toBe(3);
  expect(searches[1].exclude).toEqual([]);
  expect(searches[2]).toMatchObject({origin:"A & B",destination:"Sala",exclude:["ferry"],locks:[foundStop.gcCode]});
  await expect(travel.getByText("The route has changed. Review the new drive before saving.")).toBeVisible();
  const restoredStop = travel.locator(".travel-recommendation-list label").filter({hasText:foundStop.gcCode}).getByRole("checkbox");
  await expect(restoredStop).toBeDisabled();
  await expect(restoredStop).toBeChecked();
  expect(downloads).toBe(1);
  expect(checks).toBe(2);
  await travel.close();
  await tab.close();
});
