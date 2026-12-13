"use client";

import { Fragment, useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { AppShell } from "../../components/app-shell";
import { CountBarChart, CumulativeFindsChart } from "../../components/charts";
import { DifficultyTerrainGrid } from "../../components/difficulty-terrain-grid";
import { StatCard } from "../../components/stat-card";
import { apiFetch, getStatsSummary } from "../../lib/api";

type CountBucket = { key: string; count: number };
type PercentBucket = CountBucket & { percent: number };
type HideStats = {
  totalHides: number;
  activeHides: number;
  archivedHides: number;
  totalReceivedLogs: number;
  totalUniqueFinders: number;
  totalFavoritePoints: number;
  averageLogsPerHide: number;
  receivedLogsByYear: CountBucket[];
  receivedLogsByMonth: CountBucket[];
  cumulativeReceivedLogsByMonth: CountBucket[];
  receivedLogsByCalendarMonth: PercentBucket[];
  receivedLogsByWeekday: PercentBucket[];
  receivedLogsByType: PercentBucket[];
  receivedFoundDateMatrix: CountBucket[];
  placedHiddenDateMatrix: CountBucket[];
  hidesByYear: CountBucket[];
  hidesByMonth: CountBucket[];
  hidesByType: PercentBucket[];
  hidesBySize: PercentBucket[];
  hidesByDifficulty: PercentBucket[];
  hidesByTerrain: PercentBucket[];
  hidesByCountry: CountBucket[];
  hidesByRegion: CountBucket[];
  hidesByDifficultyTerrain: Array<{ difficulty: number; terrain: number; count: number }>;
  finderCountryBuckets: PercentBucket[];
  finderBuckets: PercentBucket[];
  recentReceivedLogs: Array<{
    date: string;
    finder: string;
    type: string;
    text: string | null;
    gcCode: string;
    cacheName: string;
  }>;
  hideSummaryRows: Array<{ label: string; value: string }>;
  logsReceived: Array<{
    hidden: string | null;
    lastFound: string | null;
    finds: number;
    daysPerFind: number | null;
    favoritePoints: number;
    gcCode: string;
    name: string;
    cacheType: string | null;
  }>;
  topLoggedHides: Array<{
    gcCode: string;
    name: string;
    count: number;
    cacheType: string | null;
    placedAt: string | null;
  }>;
  maintenanceQueue?: Array<{
    gcCode: string;
    name: string;
    cacheType: string | null;
    latitude: number | null;
    longitude: number | null;
    severity: "high" | "medium" | "low";
    reasons: string[];
    recentDnfCount: number;
    needsMaintenanceSince: string | null;
    lastFoundDate: string | null;
    lastLogDate: string | null;
    daysSinceLastFind: number | null;
  }>;
};

const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ratingValues = ["1.0", "1.5", "2.0", "2.5", "3.0", "3.5", "4.0", "4.5", "5.0"];

function percentFor(data: PercentBucket[], key: string) {
  return data.find((row) => row.key === key) ?? { key, count: 0, percent: 0 };
}

function PercentTable({ title, data, rows, collapsedRows }: { title: string; data: PercentBucket[]; rows?: string[]; collapsedRows?: number }) {
  const [expanded, setExpanded] = useState(false);
  const visibleRows = rows ? rows.map((key) => percentFor(data, key)) : data;
  const displayedRows = collapsedRows && !expanded ? visibleRows.slice(0, collapsedRows) : visibleRows;
  const canCollapse = Boolean(collapsedRows && visibleRows.length > collapsedRows);
  const max = Math.max(1, ...visibleRows.map((row) => row.count));
  return (
    <section className="mini-table">
      <h3>{title}</h3>
      <div className="hide-percent-grid">
        <div className="hide-percent-row hide-percent-head">
          <span>Name</span>
          <span>Amount</span>
          <span>Percent</span>
          <span />
        </div>
        {displayedRows.map((row) => (
          <div className="hide-percent-row" key={row.key}>
            <span>{row.key}</span>
            <strong>{row.count}</strong>
            <span>{row.percent.toFixed(row.percent % 1 === 0 ? 0 : 2)}%</span>
            <span className="bar-track">
              {row.count > 0 ? <span style={{ width: `${(row.count / max) * 100}%` }} /> : null}
            </span>
          </div>
        ))}
      </div>
      {canCollapse ? (
        <button className="table-collapse-button" type="button" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
          {expanded ? "Show fewer" : `Show all ${visibleRows.length}`}
        </button>
      ) : null}
    </section>
  );
}

function CountPercentTable({ title, data, total }: { title: string; data: CountBucket[]; total: number }) {
  return (
    <PercentTable
      title={title}
      data={data.map((row) => ({ ...row, percent: total > 0 ? (row.count / total) * 100 : 0 }))}
    />
  );
}

function MaintenanceQueuePanel({ items }: { items: NonNullable<HideStats["maintenanceQueue"]> }) {
  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(
    () => new Set(items.filter((item) => item.latitude != null && item.longitude != null).map((item) => item.gcCode))
  );

  useEffect(() => {
    setSelectedCodes(new Set(items.filter((item) => item.latitude != null && item.longitude != null).map((item) => item.gcCode)));
  }, [items]);

  function toggleCode(gcCode: string) {
    setSelectedCodes((current) => {
      const next = new Set(current);
      if (next.has(gcCode)) next.delete(gcCode);
      else next.add(gcCode);
      return next;
    });
  }

  const exportableSelected = items.filter(
    (item) => selectedCodes.has(item.gcCode) && item.latitude != null && item.longitude != null
  );

  function exportMaintenanceGpx() {
    if (!exportableSelected.length) return;
    const esc = (value: string) => value.replace(/[<>&'"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[ch] ?? ch));
    const waypoints = exportableSelected
      .map(
        (item) =>
          `  <wpt lat="${item.latitude}" lon="${item.longitude}"><name>${esc(item.gcCode)}</name><desc>${esc(`${item.name} — ${item.reasons.join("; ")}`)}</desc></wpt>`
      )
      .join("\n");
    const route = exportableSelected
      .map((item) => `    <rtept lat="${item.latitude}" lon="${item.longitude}"><name>${esc(item.gcCode)} ${esc(item.name)}</name></rtept>`)
      .join("\n");
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Geostats" xmlns="http://www.topografix.com/GPX/1/1">\n${waypoints}\n  <rte>\n    <name>Geostats Maintenance Route</name>\n${route}\n  </rte>\n</gpx>`;
    const url = URL.createObjectURL(new Blob([xml], { type: "application/gpx+xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "geostats-maintenance-route.gpx";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <section className="panel hide-report-section maintenance-panel">
      <div className="panel-heading">
        <div>
          <h2>Needs attention</h2>
          <small className="muted">Active hides with Needs Maintenance logs, consecutive DNFs, or 180+ day droughts.</small>
        </div>
        <div className="logbook-header-actions">
          <Link className="secondary-button" href="/upload">
            Import latest logs
          </Link>
          {items.length > 0 ? (
            <button
              type="button"
              className="primary-button"
              disabled={exportableSelected.length === 0}
              onClick={exportMaintenanceGpx}
              title={exportableSelected.length === 0 ? "Select hides with coordinates to export a GPX route" : undefined}
            >
              Export maintenance GPX ({exportableSelected.length})
            </button>
          ) : null}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="muted">All active hides look healthy right now.</p>
      ) : (
        <div className="maintenance-queue-list">
          {items.map((item) => {
            const hasCoords = item.latitude != null && item.longitude != null;
            return (
              <label key={item.gcCode} className={`maintenance-item severity-${item.severity}`}>
                <input
                  type="checkbox"
                  checked={selectedCodes.has(item.gcCode)}
                  disabled={!hasCoords}
                  onChange={() => toggleCode(item.gcCode)}
                />
                <div className="maintenance-item-copy">
                  <div className="maintenance-item-title">
                    <span className={`severity-pill severity-${item.severity}`}>{item.severity}</span>
                    <a href={`https://coord.info/${item.gcCode}`} rel="noreferrer" target="_blank">
                      <strong>{item.gcCode}</strong>
                    </a>
                    {item.name !== item.gcCode && <strong>{item.name}</strong>}
                  </div>
                  <p className="muted">
                    {item.reasons.join(" · ")}
                    {!hasCoords ? " · Coordinates missing (import My Hides GPX to include in route)" : ""}
                  </p>
                </div>
                <small className="maintenance-item-meta muted">
                  {item.lastFoundDate ? `Last found ${item.lastFoundDate}` : "No recorded finds"}
                </small>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

function OwnedStatsTable({ rows }: { rows: HideStats["hideSummaryRows"] }) {
  return (
    <section className="panel hide-report-section">
      <h2>Owned cache statistics</h2>
      <div className="hide-summary-table">
        {rows.map((row) => (
          <Fragment key={row.label}>
            <span>{row.label}</span>
            <strong>{row.value}</strong>
          </Fragment>
        ))}
      </div>
    </section>
  );
}

function LogsReceivedTable({ rows, ownerName }: { rows: HideStats["logsReceived"]; ownerName: string }) {
  const totalLogs = rows.reduce((sum, row) => sum + row.finds, 0);
  return (
    <section className="panel hide-report-section">
      <h2>Logs received</h2>
      <div className="hide-log-table">
        <span>Hidden</span>
        <span>Last log</span>
        <span>Logs</span>
        <span>Days/log</span>
        <span>FP</span>
        <span>GC Code</span>
        <span>Cache name</span>
        {rows.map((row) => (
          <Fragment key={row.gcCode}>
            <span>{row.hidden ?? "-"}</span>
            <span>{row.lastFound ?? "-"}</span>
            <strong>{row.finds}</strong>
            <span>{row.daysPerFind == null ? "-" : row.daysPerFind.toFixed(1)}</span>
            <span>{row.favoritePoints}</span>
            <a href={`https://coord.info/${row.gcCode}`} rel="noreferrer" target="_blank">
              {row.gcCode}
            </a>
            <span>{row.name}</span>
          </Fragment>
        ))}
      </div>
      <p className="hide-table-note">
        {totalLogs} logs on {rows.length} geocaches owned by {ownerName}.
      </p>
    </section>
  );
}

function RecentReceivedLogs({ rows }: { rows: HideStats["recentReceivedLogs"] }) {
  const [expanded, setExpanded] = useState(false);
  const displayedRows = expanded ? rows : rows.slice(0, 10);
  const canCollapse = rows.length > 10;
  return (
    <section className="panel hide-report-section">
      <h2>Recent imported logs</h2>
      <details className="outing"><summary>Finder feedback by cache</summary>
      {Array.from(new Set(rows.map(r=>r.gcCode))).map(code=>{
        const timeline=rows.filter(r=>r.gcCode===code).sort((a,b)=>b.date.localeCompare(a.date))
        const months=new Map<string,number>()
        for(const row of timeline){const key=row.date.slice(0,7);months.set(key,(months.get(key)??0)+1)}
        return <details key={code}><summary>{code}{timeline[0]?.cacheName && timeline[0].cacheName !== code && " · " + timeline[0].cacheName} · {timeline.length} logs</summary>
        <Link href={"/outings?tab=Journal&kind=Maintenance&code="+code}>Record maintenance</Link>
        {[...months].map(([month,n])=><p key={month}>{month} <meter value={n} max={Math.max(...months.values())}/> {n} logs</p>)}
        {timeline.map((row,i)=><p key={i}>{row.date} · {row.finder} · {row.type} · {row.text}</p>)}</details>
      })}</details>
      <div className="hide-recent-log-table">
        <span>Date</span>
        <span>Type</span>
        <span>Logger</span>
        <span>Cache</span>
        {displayedRows.map((row, index) => (
          <Fragment key={`${row.gcCode}-${row.date}-${row.finder}-${row.type}-${index}`}>
            <span>{row.date}</span>
            <strong>{row.type}</strong>
            <span>{row.finder}</span>
            <a href={`https://coord.info/${row.gcCode}`} rel="noreferrer" target="_blank" title={row.cacheName}>
              {row.gcCode}
            </a>
          </Fragment>
        ))}
      </div>
      {rows.length === 0 ? <p className="muted">No imported owner logs yet.</p> : null}
      {rows.length === 100 ? <p className="hide-table-note">Showing the 100 most recent imported logs.</p> : null}
      {canCollapse ? (
        <button className="table-collapse-button" type="button" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
          {expanded ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      ) : null}
    </section>
  );
}

function CalendarHeatmap({ title, data }: { title: string; data: CountBucket[] }) {
  const counts = new Map(data.map((bucket) => [bucket.key, bucket.count]));
  const max = Math.max(1, ...data.map((bucket) => bucket.count));
  const filled = data.filter((bucket) => bucket.count > 0).length;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  return (
    <section className="panel hide-report-section">
      <h2>{title}</h2>
      <div className="calendar-grid hide-calendar-grid">
        <span />
        {Array.from({ length: 31 }, (_, day) => (
          <span key={day + 1}>{day + 1}</span>
        ))}
        {monthNames.map((month, monthIndex) => (
          <Fragment key={month}>
            <strong>{month}</strong>
            {Array.from({ length: 31 }, (_, dayIndex) => {
              const day = dayIndex + 1;
              const key = `${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const count = counts.get(key) ?? 0;
              return (
                <span
                  className={count > 0 ? "calendar-cell filled" : "calendar-cell"}
                  key={key}
                  style={{ "--intensity": count / max } as CSSProperties & Record<"--intensity", number>}
                  title={`${key}: ${count}`}
                >
                  {count || ""}
                </span>
              );
            })}
          </Fragment>
        ))}
      </div>
      <div className="mini-table-footer">
        <span>Filled dates</span>
        <strong>
          {filled}/366 ({((filled / 366) * 100).toFixed(1)}%)
        </strong>
      </div>
    </section>
  );
}

function MonthPerYearTable({ data }: { data: CountBucket[] }) {
  const years = useMemo(() => [...new Set(data.map((bucket) => bucket.key.slice(0, 4)))].sort((a, b) => b.localeCompare(a)), [data]);
  const [selectedYear, setSelectedYear] = useState("all");
  const visibleYears = selectedYear === "all" ? years : years.filter((year) => year === selectedYear);
  const counts = new Map(data.map((bucket) => [bucket.key, bucket.count]));

  return (
    <section className="panel hide-report-section">
      <h2>Logs on my hides by month per year</h2>
      <div className="tab-list">
        {years.map((year) => (
          <button className={selectedYear === year ? "active" : ""} key={year} type="button" onClick={() => setSelectedYear(year)}>
            {year}
          </button>
        ))}
        <button className={selectedYear === "all" ? "active" : ""} type="button" onClick={() => setSelectedYear("all")}>
          All
        </button>
      </div>
      <div className="hide-month-table">
        {visibleYears.map((year) => (
          <Fragment key={year}>
            <h3>{year}</h3>
            <div className="month-grid">
              <div className="month-grid-label">Month</div>
              {monthLabels.map((month) => (
                <div key={month}>{month}</div>
              ))}
              <div className="month-grid-label">Finds</div>
              {monthLabels.map((_, index) => {
                const key = `${year}-${String(index + 1).padStart(2, "0")}`;
                return <strong key={key}>{counts.get(key) || ""}</strong>;
              })}
            </div>
          </Fragment>
        ))}
        {years.length === 0 ? <p className="muted">No received logs yet.</p> : null}
      </div>
    </section>
  );
}

export default function HidesPage() {
  const [hideStats, setHideStats] = useState<HideStats | null>(null);
  const [ownerName, setOwnerName] = useState("you");
  const hasFinderCountries = hideStats?.finderCountryBuckets?.some((row) => row.key !== "Unknown" && row.count > 0) ?? false;

  useEffect(() => {
    let active = true;
    void getStatsSummary<{ hideStats?: HideStats }>()
      .then((data) => {
        if (active) {
          setHideStats(data.stats.hideStats ?? null);
        }
      })
      .catch(() => {
        if (active) {
          setHideStats(null);
        }
      });
    void apiFetch<{ user?: { username?: string } }>("/auth/me")
      .then((data) => {
        if (active) {
          setOwnerName(data.user?.username ?? "you");
        }
      })
      .catch(() => {
        if (active) {
          setOwnerName("you");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <AppShell>
      <header className="page-header">
        <div>
          <p className="eyebrow">Owner statistics</p>
          <h1>Hides</h1><div className="outing-row"><Link href="/outings?tab=Journal&kind=Maintenance">Maintenance history</Link><Link href="/outings?tab=Journal&kind=Supplies">Supplies</Link><a href="/logsheet.html" target="_blank" rel="noreferrer">Print log sheets & labels</a></div>
        </div>
      </header>
      <section className="stat-grid">
        <StatCard label="Owned" value={hideStats?.totalHides ?? 0} />
        <StatCard label="Active" value={hideStats?.activeHides ?? 0} />
        <StatCard label="Received logs" value={hideStats?.totalReceivedLogs ?? 0} />
        <StatCard label="Needs attention" value={hideStats?.maintenanceQueue?.length ?? 0} />
      </section>

      <MaintenanceQueuePanel items={hideStats?.maintenanceQueue ?? []} />

      <section className="two-column">
        <div className="panel">
          <h2>Cumulative logs on my caches</h2>
          <CumulativeFindsChart data={hideStats?.cumulativeReceivedLogsByMonth ?? []} />
        </div>
        <div className="panel">
          <h2>Caching karma</h2>
          <CountBarChart data={hideStats?.receivedLogsByYear ?? []} />
        </div>
      </section>

      <MonthPerYearTable data={hideStats?.receivedLogsByMonth ?? []} />
      <OwnedStatsTable rows={hideStats?.hideSummaryRows ?? []} />
      <LogsReceivedTable rows={hideStats?.logsReceived ?? []} ownerName={ownerName} />
      <RecentReceivedLogs rows={hideStats?.recentReceivedLogs ?? []} />

      <section className="panel hide-report-section">
        <h2>Finder and favorite breakdowns</h2>
        <div className="stats-breakdown-grid">
          {hasFinderCountries ? <PercentTable title="Finders by country" data={hideStats?.finderCountryBuckets ?? []} /> : null}
          <CountPercentTable title="Placed by country" data={hideStats?.hidesByCountry ?? []} total={hideStats?.totalHides ?? 0} />
          <PercentTable title="Top finders of my caches" data={hideStats?.finderBuckets ?? []} collapsedRows={10} />
          <PercentTable title="Received log types" data={hideStats?.receivedLogsByType ?? []} />
          <PercentTable title="Placed by type" data={hideStats?.hidesByType ?? []} />
          <PercentTable title="Placed by size" data={hideStats?.hidesBySize ?? []} />
        </div>
      </section>

      <section className="panel hide-report-section">
        <h2>Placed ratings</h2>
        <div className="stats-breakdown-grid">
          <PercentTable title="Placed by difficulty rating" data={hideStats?.hidesByDifficulty ?? []} rows={ratingValues} />
          <PercentTable title="Placed by terrain rating" data={hideStats?.hidesByTerrain ?? []} rows={ratingValues} />
        </div>
      </section>

      <section className="panel hide-report-section">
        <h2>Placed D/T chart</h2>
        <DifficultyTerrainGrid data={hideStats?.hidesByDifficultyTerrain ?? []} />
      </section>

      <CalendarHeatmap title="Placed by hidden date" data={hideStats?.placedHiddenDateMatrix ?? []} />
      <CalendarHeatmap title="Received by log date" data={hideStats?.receivedFoundDateMatrix ?? []} />

      <section className="panel hide-report-section">
        <h2>Received logs</h2>
        <div className="stats-breakdown-grid">
          <PercentTable title="Logs by calendar month" data={hideStats?.receivedLogsByCalendarMonth ?? []} />
          <PercentTable title="Logs by weekday" data={hideStats?.receivedLogsByWeekday ?? []} />
        </div>
      </section>
    </AppShell>
  );
}
