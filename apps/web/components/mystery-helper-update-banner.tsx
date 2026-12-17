"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { helperUpdateAvailable } from "../lib/mystery-sync-policy";
import { recordMysteryHelperScope, recordNoLegacyHelperOnMysteries } from "../lib/mystery-helper-navigation";
import { MYSTERY_USERSCRIPT_VERSION } from "../lib/mystery-userscript";

export function MysteryHelperUpdateBanner() {
  const [installedVersion, setInstalledVersion] = useState<string | null>(null);

  const [automatic, setAutomatic] = useState<string | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const readVersion = () => {
      const version = root.getAttribute("data-geostats-helper-version");
      // Helpers released before version reporting still advertise note support.
      const legacyHelper = root.hasAttribute("data-geostats-note-batch-support");
      const detectedVersion = version || (legacyHelper ? "unknown" : null);
      recordMysteryHelperScope(detectedVersion, window.localStorage);
      setInstalledVersion(detectedVersion);
      setAutomatic(root.getAttribute("data-geostats-helper-auto-update"));
    };
    const observer = new MutationObserver(readVersion);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-geostats-helper-version", "data-geostats-helper-auto-update", "data-geostats-note-batch-support"],
    });
    readVersion();
    const confirmNoLegacyHelper = () => {
      recordNoLegacyHelperOnMysteries(root, window.localStorage);
    };
    let settleTimer: number | undefined;
    const scheduleConfirm = () => {
      settleTimer = window.setTimeout(confirmNoLegacyHelper, 0);
    };
    if (document.readyState === "complete") {
      scheduleConfirm();
    } else {
      window.addEventListener("load", scheduleConfirm, { once: true });
    }
    return () => {
      observer.disconnect();
      window.removeEventListener("load", scheduleConfirm);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, []);

  const outdated = helperUpdateAvailable(installedVersion, MYSTERY_USERSCRIPT_VERSION);
  if (!installedVersion || (!outdated && automatic !== "false")) return null;

  return (
    <section className="mystery-helper-update-banner" role="status" aria-label="Geocaching helper update">
      <div>
        <strong>{automatic === "false" ? "Browser helper automatic updates are off" : "Geocaching browser script update available"}</strong>
        <p>
          {outdated && (installedVersion === "unknown"
            ? "Your helper does not report its version. "
            : `Your helper is version ${installedVersion}. Version ${MYSTERY_USERSCRIPT_VERSION} is available. `)}
          {automatic === "false"
            ? "Enable update checks in Tampermonkey. If you pasted or edited the script, reinstall it from the link and reload Geostats."
            : automatic === "true"
              ? "Tampermonkey checks automatically. Reload this page after the update to use the new version."
              : "Confirm the update in Tampermonkey, then reload this page. If you see script text, copy the update link and use Install from URL under Utilities in the Tampermonkey dashboard."}
        </p>
      </div>
      <a className="secondary-button icon-button" href="/mysteries/tampermonkey.user.js" target="_blank" rel="noreferrer">
        <ExternalLink size={17} /> Update browser script
      </a>
    </section>
  );
}
