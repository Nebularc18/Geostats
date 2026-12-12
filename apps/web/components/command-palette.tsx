"use client";

import { useEffect, useMemo, useState } from "react";
import { destinations as PAGES } from "./destinations";
import { useRouter } from "next/navigation";
import { ArrowRight, Compass, KeyRound, Navigation, Search, X } from "lucide-react";
import {
  formatCoordinateDd,
  formatCoordinateDdm,
  formatCoordinateDms,
  parseAnyCoordinate,
  rot13
} from "@geostats/shared";
import { apiFetch } from "../lib/api";
import { Modal } from "./ui/modal";
import { shouldUseDocumentNavigationForMysteries } from "../lib/mystery-helper-navigation";

type SearchFind = {
  id: string;
  gcCode: string;
  name: string;
  foundDate: string;
  cacheType: string | null;
};

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [finds, setFinds] = useState<SearchFind[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (open) {
      setQuery("");
      setFinds([]);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setSearching(false);
    setFinds([]);
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }
    let active = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void apiFetch<{ finds: SearchFind[] }>(`/stats/finds?q=${encodeURIComponent(trimmed)}&limit=6&facets=false`)
        .then((res) => {
          if (active) setFinds(res.finds ?? []);
        })
        .catch(() => {
          if (active) setFinds([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const trimmed = query.trim();
  const directGcCode = useMemo(() => {
    const match = trimmed.toUpperCase().match(/^GC[A-Z0-9]{2,12}$/);
    return match ? match[0] : null;
  }, [trimmed]);

  const rot13Preview = useMemo(() => {
    const match = trimmed.match(/^rot13\s+(.+)$/i);
    return match ? rot13(match[1]!) : null;
  }, [trimmed]);

  const parsedCoord = useMemo(() => (trimmed.length >= 6 ? parseAnyCoordinate(trimmed) : null), [trimmed]);

  const matchedPages = useMemo(() => {
    if (!trimmed) return PAGES.slice(0, 8);
    const q = trimmed.toLowerCase();
    return PAGES.filter(
      (page) => page.label.toLowerCase().includes(q) || page.href.includes(q) || page.group.toLowerCase().includes(q)
    ).slice(0, 8);
  }, [trimmed]);

  if (!open) return null;

  function go(href: string) {
    onClose();
    if (
      href === "/mysteries" &&
      shouldUseDocumentNavigationForMysteries(document.documentElement, window.localStorage)
    ) {
      window.location.href = href;
      return;
    }
    router.push(href);
  }

  return (
    <Modal className="ds-cmdk-backdrop" label="Quick command palette" onClose={onClose}>
      <div
        className="ds-cmdk-dialog"
        onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key) || event.nativeEvent.isComposing) return;
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".ds-cmdk-item"));
          const index = items.findIndex((item) => item === event.target);
          if (!items.length) return;
          if (event.key === "Enter") {
            if (event.target instanceof HTMLInputElement) items[0]?.click();
            return;
          }
          event.preventDefault();
          const next =
            event.key === "ArrowDown" ? (index + 1) % items.length : index <= 0 ? items.length - 1 : index - 1;
          items[next]?.focus();
        }}
      >
        <div className="ds-cmdk-input-row">
          <Search size={18} />
          <input
            aria-label="Search pages and finds"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Jump to page, GC code, log text, coordinates, or 'rot13 ...'"
          />
          <button type="button" className="row-delete" aria-label="Close command palette" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="ds-cmdk-results">
          {rot13Preview ? (
            <div className="ds-cmdk-instant">
              <span>
                <KeyRound size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                ROT13 Decode
              </span>
              <code>{rot13Preview}</code>
            </div>
          ) : null}

          {parsedCoord ? (
            <div className="ds-cmdk-instant">
              <span>
                <Compass size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                Coordinate Converter
              </span>
              <code>DDM: {formatCoordinateDdm(parsedCoord.latitude, parsedCoord.longitude)}</code>
              <code>DD: {formatCoordinateDd(parsedCoord.latitude, parsedCoord.longitude)}</code>
              <code>DMS: {formatCoordinateDms(parsedCoord.latitude, parsedCoord.longitude)}</code>
            </div>
          ) : null}

          {directGcCode ? (
            <div>
              <p className="ds-cmdk-group-label">Direct GC Code</p>
              <div className="ds-cmdk-list">
                <button type="button" className="ds-cmdk-item" onClick={() => go(`/cache/${directGcCode}`)}>
                  <span className="ds-cmdk-item-main">
                    <Compass size={16} />
                    <strong>Open {directGcCode}</strong>
                  </span>
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          ) : null}

          {finds.length > 0 ? (
            <div>
              <p className="ds-cmdk-group-label">Matching Finds {searching ? "…" : ""}</p>
              <div className="ds-cmdk-list">
                {finds.map((find) => (
                  <button
                    key={find.id}
                    type="button"
                    className="ds-cmdk-item"
                    onClick={() => go(`/cache/${find.gcCode}`)}
                  >
                    <span className="ds-cmdk-item-main">
                      <strong>{find.gcCode}</strong>
                      <span>{find.name}</span>
                    </span>
                    <small>{find.foundDate}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {trimmed && !matchedPages.length && !finds.length && !directGcCode && !parsedCoord && !rot13Preview && (
            <p className="muted" role="status">
              {searching ? "Searching…" : "No matching pages or finds."}
            </p>
          )}
          {matchedPages.length > 0 ? (
            <div>
              <p className="ds-cmdk-group-label">Navigation</p>
              <div className="ds-cmdk-list">
                {matchedPages.map((page) => {
                  const Icon = page.icon;
                  return (
                    <button key={page.href} type="button" className="ds-cmdk-item" onClick={() => go(page.href)}>
                      <span className="ds-cmdk-item-main">
                        <Icon size={16} />
                        <span>{page.label}</span>
                      </span>
                      <small>{page.group}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
