"use client";

import {usePreference} from "../lib/preferences";
import styles from "./app-shell.module.css";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Compass, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Search, Shield, Sun, X } from "lucide-react";
import { API_URL, apiFetch, invalidateStatsSummaryCache, setStatsSummaryAccount } from "../lib/api";
import { ClerkSignOutButton } from "./clerk-sign-out-button";
import { CommandPalette } from "./command-palette";
import { GlobalDropImport } from "./global-drop-import";
import { getPublicRuntimeConfig, isClerkEnabled } from "../lib/runtime-config";
import { clearCachedClerkSession } from "../lib/clerk-session-cache";
import { shouldUseDocumentNavigationForMysteries } from "../lib/mystery-helper-navigation";

import { destinations } from "./destinations";
import { Modal } from "./ui/modal";

const groups = Array.from(new Set(destinations.map((page) => page.group)));

function maybeNavigateMysteriesDocument(event: MouseEvent<HTMLAnchorElement>, href: string) {
  if (
    href !== "/mysteries" ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  if (shouldUseDocumentNavigationForMysteries(document.documentElement, window.localStorage)) {
    event.preventDefault();
    window.location.assign(href);
  }
}

let hasCompletedProfileCheck = false;
let profileCheckGeneration = 0;
let trackedImportsAccount: string | null = null;
const trackedImports = new Set<string>();

function syncTrackedImportsAccount(userId: string | null) {
  if (userId === null || (trackedImportsAccount !== null && trackedImportsAccount !== userId)) {
    trackedImports.clear();
  }
  trackedImportsAccount = userId;
}

const RUNTIME_CONFIG = getPublicRuntimeConfig();
const DEV_AUTO_LOGIN = RUNTIME_CONFIG.devAutoLogin;
const DEV_OFFLINE = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_DEV_OFFLINE === "true";
const DEV_AUTO_LOGIN_ATTEMPT_KEY = "geostats_dev_auto_login_attempted";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "geostats_sidebar_collapsed";
const THEME_STORAGE_KEY = "geostats_theme";
const CLERK_ENABLED = isClerkEnabled(RUNTIME_CONFIG);

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [pins,pin]=usePreference<string[]>("favourites",[])
  const [recent,remember,ready]=usePreference<string[]>("recent",[])
  useEffect(()=>{
    if(ready&&/^\/cache\/GC[A-Z0-9]+$/i.test(pathname)&&recent[0]!==pathname)remember([pathname,...recent.filter(p=>p!==pathname)].slice(0,6))
  },[ready,pathname,recent])
  useEffect(()=>{if("serviceWorker" in navigator&&process.env.NODE_ENV==="production")void navigator.serviceWorker.register("/mysteries-sw.js").catch(()=>{})},[])

  const router = useRouter();
  const [profileChecked, setProfileChecked] = useState(hasCompletedProfileCheck || DEV_OFFLINE);
  const [adminAccess, setAdminAccess] = useState(DEV_OFFLINE);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const railRef = useRef<HTMLElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [importNotice, setImportNotice] = useState("");
  const [freshness, setFreshness] = useState<{ label: string; stale: boolean } | null>(null);

  useEffect(() => {
    railRef.current?.querySelector("[aria-current=page]")?.scrollIntoView({ block: "nearest" });
  }, [pathname, adminAccess]);

  useEffect(() => {
    if (DEV_OFFLINE) return;
    let active = true;
    let pollTimer: number | undefined;
    let pollFailures = 0;
    let wasSyncing = false;
    let requestSeq = 0;
    type ImportRecord = { id: string; fileName: string; status: string; updatedAt?: string | null; createdAt?: string | null };
    const fetchFreshness = () => {
      const seq = ++requestSeq;
      void apiFetch<ImportRecord[] | { imports?: ImportRecord[]; lastCompletedAt?: string | null }>("/imports")
        .then((res) => {
          if (!active || seq !== requestSeq) return;
          pollFailures = 0;
          const items = Array.isArray(res) ? res : (res?.imports ?? []);
          const notices: string[] = [];
          for (const item of items) {
            if (item.status === "QUEUED" || item.status === "PROCESSING") trackedImports.add(item.id);
            else if ((item.status === "FAILED" || item.status === "COMPLETED") && trackedImports.delete(item.id)) {
              notices.push(item.fileName + (item.status === "FAILED" ? " failed" : " completed"));
            }
          }
          if (notices.length) setImportNotice(notices.join(" · "));
          const pending = items.find((item) => item.status === "QUEUED" || item.status === "PROCESSING");
          if (pending) {
            wasSyncing = true;
            setFreshness({ label: "Syncing import…", stale: false });
            window.clearTimeout(pollTimer);
            pollTimer = window.setTimeout(fetchFreshness, 4000);
            return;
          }
          wasSyncing = false;
          const stamp = items.reduce(
            (latest, item) => {
              if (item.status !== "COMPLETED") return latest;
              const time = Date.parse(item.updatedAt ?? item.createdAt ?? "");
              return Number.isFinite(time) ? Math.max(latest, time) : latest;
            },
            Array.isArray(res) ? 0 : Date.parse(res?.lastCompletedAt ?? "") || 0
          );
          if (!stamp) {
            setFreshness({ label: "No imports yet", stale: true });
            return;
          }
          const days = Math.floor((Date.now() - new Date(stamp).getTime()) / (1000 * 60 * 60 * 24));
          if (!Number.isFinite(days) || days <= 0) {
            setFreshness({ label: "Synced today", stale: false });
          } else if (days <= 14) {
            setFreshness({ label: `Synced ${days}d ago`, stale: false });
          } else {
            setFreshness({ label: `Needs sync (${days}d)`, stale: true });
          }
        })
        .catch(() => {
          if (!active || seq !== requestSeq || !wasSyncing) return;
          pollFailures += 1;
          if (pollFailures <= 3) {
            window.clearTimeout(pollTimer);
            pollTimer = window.setTimeout(fetchFreshness, 6000);
          } else {
            wasSyncing = false;
            setFreshness({ label: "Check imports", stale: true });
          }
        });
    };
    fetchFreshness();
    const onImportsUpdated = (event: Event) => {
      const job = (event as CustomEvent).detail;
      if (job?.id) trackedImports.add(job.id);
      wasSyncing = true;
      pollFailures = 0;
      fetchFreshness();
    };
    // External imports can finish while another tab or GSAK has focus.
    window.addEventListener("focus", fetchFreshness);
    window.addEventListener("geostats:imports-updated", onImportsUpdated);
    return () => {
      active = false;
      window.clearTimeout(pollTimer);
      window.removeEventListener("focus", fetchFreshness);
      window.removeEventListener("geostats:imports-updated", onImportsUpdated);
    };
  }, []);

  useEffect(() => {
    setSidebarCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true");
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (savedTheme === "light" || savedTheme === "dark") {
      setTheme(savedTheme);
      document.documentElement.dataset.theme = savedTheme;
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCmdkOpen((current) => {
          if (!current && document.querySelector('[role="dialog"][aria-modal="true"]')) {
            return false;
          }
          return !current;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (DEV_OFFLINE) return;

    let active = true;
    void apiFetch<{ isAdmin: boolean }>("/admin/access")
      .then((data) => {
        if (active) setAdminAccess(data.isAdmin);
      })
      .catch(() => {
        if (active) setAdminAccess(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (DEV_OFFLINE) {
      hasCompletedProfileCheck = true;
      setProfileChecked(true);
      return;
    }
    if (hasCompletedProfileCheck) {
      // Another shell can complete the check between this shell's first render and effect.
      setProfileChecked(true);
      return;
    }

    let active = true;
    const generation = profileCheckGeneration;
    void apiFetch<{ profile: any }>("/profile")
      .then((data) => {
        if (!active || generation !== profileCheckGeneration) return;
        const userId = typeof data.profile?.userId === "string" ? data.profile.userId : null;
        setStatsSummaryAccount(userId);
        syncTrackedImportsAccount(userId);
        if (!data.profile) {
          if (pathname === "/admin" || pathname.startsWith("/admin/")) {
            void apiFetch<{ isAdmin: boolean }>("/admin/access")
              .then((access) => {
                if (!active || generation !== profileCheckGeneration) return;
                if (!access.isAdmin) {
                  router.replace("/onboarding");
                  return;
                }
                setProfileChecked(true);
              })
              .catch(() => {
                if (active && generation === profileCheckGeneration) router.replace("/login");
              });
            return;
          }
          router.replace("/onboarding");
          return;
        }
        sessionStorage.removeItem(DEV_AUTO_LOGIN_ATTEMPT_KEY);
        hasCompletedProfileCheck = true;
        setProfileChecked(true);
      })
      .catch(() => {
        if (!active || generation !== profileCheckGeneration) return;
        if (DEV_AUTO_LOGIN) {
          void apiFetch<{ mode: string }>("/auth/config")
            .then((config) => {
              if (!active) return;
              if (config.mode === "dev") {
                if (sessionStorage.getItem(DEV_AUTO_LOGIN_ATTEMPT_KEY) === "true") {
                  sessionStorage.removeItem(DEV_AUTO_LOGIN_ATTEMPT_KEY);
                  router.replace("/login");
                  return;
                }
                sessionStorage.setItem(DEV_AUTO_LOGIN_ATTEMPT_KEY, "true");
                const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
                window.location.href = `${API_URL}/auth/dev?returnTo=${encodeURIComponent(returnTo)}`;
                return;
              }
              sessionStorage.removeItem(DEV_AUTO_LOGIN_ATTEMPT_KEY);
              router.replace("/login");
            })
            .catch(() => {
              if (active) {
                sessionStorage.removeItem(DEV_AUTO_LOGIN_ATTEMPT_KEY);
                router.replace("/login");
              }
            });
          return;
        }
        router.replace("/login");
      });

    return () => {
      active = false;
    };
  }, [pathname, router]);

  async function clearLocalSession() {
    clearCachedClerkSession(window.sessionStorage);
    invalidateStatsSummaryCache();
    setStatsSummaryAccount(null);
    syncTrackedImportsAccount(null);
    if (DEV_OFFLINE) return;
    profileCheckGeneration += 1;
    hasCompletedProfileCheck = false;
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } finally {
      profileCheckGeneration += 1;
      hasCompletedProfileCheck = false;
    }
  }

  async function logout() {
    await clearLocalSession();
    router.push("/login");
  }

  function toggleSidebar() {
    const nextCollapsed = !sidebarCollapsed;
    setSidebarCollapsed(nextCollapsed);
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(nextCollapsed));
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  }

  function navigation(mobile: boolean) {
    const compact = !mobile && sidebarCollapsed;
    return (
      <>
        <div className={styles.brand}>
          <Link href="/dashboard" aria-label="Geostats dashboard" onClick={() => setMenuOpen(false)}>
            <Compass size={30} />
            {!compact && "Geostats"}
          </Link>
          <button
            type="button"
            onClick={mobile ? () => setMenuOpen(false) : toggleSidebar}
            aria-label={mobile ? "Close menu" : compact ? "Expand navigation" : "Collapse navigation"}
          >
            {mobile ? <X /> : compact ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </div>
        <button
          type="button"
          className={styles.search}
          aria-label="Open command palette"
          onClick={() => {
            setMenuOpen(false);
            setCmdkOpen(true);
          }}
        >
          <Search size={17} />
          {!compact && (
            <>
              Quick search<kbd>Ctrl K</kbd>
            </>
          )}
        </button>
        <nav aria-label="Primary">
          {!compact&&<div><button className="text-button" onClick={()=>pin(pins.includes(pathname)?pins.filter(p=>p!==pathname):[...pins,pathname])}>{pins.includes(pathname)?"★ Unpin page":"☆ Pin page"}</button>
          {pins.filter(p=>p.startsWith("/")&&!p.startsWith("//")).map(p=><Link key={p} href={p}>★ {destinations.find(d=>d.href===p)?.label??p.split("/").pop()}</Link>)}
          {!!recent.length&&<details><summary>Recent caches</summary>{recent.filter(p=>/^\/cache\/GC[A-Z0-9]+$/i.test(p)).map(p=><Link key={p} href={p}>{p.split("/").pop()}</Link>)}</details>}</div>}
          {groups.map((group) => (
            <div key={group}>
              {!compact && <h2>{group}</h2>}
              {destinations
                .filter((page) => page.group === group)
                .map(({ icon: Icon, href, label }) => (
                  <Link
                    key={href}
                    href={href}
                    title={label}
                    aria-label={label}
                    prefetch={false}
                    aria-current={pathname === href || pathname.startsWith(href + "/") ? "page" : undefined}
                    onClick={(event) => {
                      maybeNavigateMysteriesDocument(event, href);
                      setMenuOpen(false);
                    }}
                  >
                    <Icon size={18} />
                    {!compact && label}
                  </Link>
                ))}
            </div>
          ))}
          {adminAccess && (
            <Link
              href="/admin"
              title="Admin"
              onClick={() => setMenuOpen(false)}
              aria-label="Admin"
              aria-current={pathname === "/admin" ? "page" : undefined}
            >
              <Shield size={18} />
              {!compact && "Admin"}
            </Link>
          )}
        </nav>
        {freshness && !compact && (
          <Link className={styles.sync} href="/imports" onClick={() => setMenuOpen(false)}>
            <i data-stale={freshness.stale} />
            {freshness.label}
          </Link>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className="ghost-button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            {!compact && (theme === "dark" ? "Light mode" : "Dark mode")}
          </button>
          {!DEV_OFFLINE &&
            (CLERK_ENABLED ? (
              <ClerkSignOutButton collapsed={compact} onLocalLogout={clearLocalSession} />
            ) : (
              <button type="button" className="ghost-button" onClick={() => void logout()} aria-label="Sign out">
                <LogOut size={17} />
                {!compact && "Sign out"}
              </button>
            ))}
        </div>
      </>
    );
  }

  return (
    <div className={sidebarCollapsed ? `${styles.shell} ${styles.compact}` : styles.shell}>
      <aside ref={railRef} className={styles.rail} aria-label="Main navigation">
        {navigation(false)}
      </aside>
      <div className={styles.mobile}>
        <button type="button" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
          <Menu />
        </button>
        <Link href="/dashboard">
          <Compass />
          Geostats
        </Link>
        <button type="button" aria-label="Quick search" onClick={() => setCmdkOpen(true)}>
          <Search />
        </button>
      </div>
      {menuOpen && (
        <Modal className={styles.drawer} label="Menu" onClose={() => setMenuOpen(false)}>
          <div className={styles.rail}>{navigation(true)}</div>
        </Modal>
      )}
      <main className={styles.content}>
        {importNotice && <div className="panel" role="status">
          <Link href="/imports">{importNotice} · View history</Link>{" "}
          <button type="button" className="secondary-button" onClick={() => setImportNotice("")}>Dismiss</button>
        </div>}{profileChecked ? children : <p role="status">Loading profile…</p>}</main>

      <CommandPalette open={cmdkOpen} onClose={() => setCmdkOpen(false)} />
      <GlobalDropImport onOpen={() => setCmdkOpen(false)} />
    </div>
  );
}
