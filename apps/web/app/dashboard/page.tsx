"use client";

import {DashboardWidgets,NextSteps} from "../../components/dashboard-widgets";
import styles from "./dashboard.module.css";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronRight,
  Flame,
  Globe2,
  Layers,
  Map as MapIcon,
  MapPin,
  Upload
} from "lucide-react";
import { AchievementBadges } from "../../components/achievement-badges";
import { AppShell } from "../../components/app-shell";
import { apiFetch, getStatsSummary, StatsSummaryStaleError, subscribeStatsSummaryCache } from "../../lib/api";

type Bucket = { key: string; count: number };
type Summary = {
  totalFinds: number;
  foundDateMatrix?:Bucket[];
  hideStats?:{maintenanceQueue?:unknown[];totalHides?:number};
  countries?: Bucket[];
  cacheTypes?: Bucket[];
  findsByMonth?: Bucket[];
  findsByYear?: Bucket[];
  streaks?: { longest: number };
  summaryNumbers?: { bestDay?: Bucket | null; bestMonth?: Bucket | null; findsPerDay: number; cachingDays: number };
  distanceStats?: { averageDistanceKm?: number | null };
};
type Find = { id: string; gcCode: string; name: string; foundDate: string; country: string | null };
const colors = ["#54d4a0", "#69adff", "#ffba62", "#b09aff", "#f18293", "#59c8d6"];
const number = (value: number) => value.toLocaleString("en-US");
const date = (key: string) =>
  new Date(key).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    day: key.length === 7 ? undefined : "numeric",
    timeZone: "UTC"
  });

function Activity({ months }: { months: Bucket[] }) {
  const [period, setPeriod] = useState("");
  const [selected, setSelected] = useState("");
  const counts = new Map(months.map((m) => [m.key, m.count]));
  const keys = [...counts.keys()].sort().reverse();
  const years = [...new Set(keys.map((key) => key.slice(0, 4)))];
  const year = years.includes(period) ? period : "";
  const end = new Date(year ? year + "-12-01" : keys[0] + "-01");
  const bars = Array.from({ length: 12 }, (_, index) => {
    const month = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + index - 11, 1));
    const key = month.toISOString().slice(0, 7);
    return {
      key,
      count: counts.get(key) ?? 0,
      label: month.toLocaleString("en-US", { month: "short", timeZone: "UTC" })
    };
  });
  const peak = Math.max(...bars.map((m) => m.count));
  const step = Math.max(1, Math.ceil(peak / 4));
  const detail = bars.find((m) => m.key === selected);
  const total = bars.reduce((sum, m) => sum + m.count, 0);
  return (
    <section className={`panel ${styles.activity}`}>
      <header>
        <h2>Find activity</h2>
        <select
          aria-label="Activity period"
          value={year}
          onChange={(event) => {
            setPeriod(event.target.value);
            setSelected("");
          }}
        >
          <option value="">Latest 12 months</option>
          {years.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </header>
      <p aria-live="polite">
        {detail ? date(detail.key) : date(bars[0]!.key) + " – " + date(bars[11]!.key)} ·{" "}
        <b>
          {number(detail?.count ?? total)} {(detail?.count ?? total) === 1 ? "find" : "finds"}
        </b>
      </p>
      <div className={styles.plot}>
        {[4, 3, 2, 1, 0].map((tick) => (
          <div key={tick} className={styles.gridline} style={{ bottom: tick * 25 + "%" }}>
            <span>{number(tick * step)}</span>
          </div>
        ))}
        {bars.map((bar, index) => (
          <button
            key={bar.key}
            type="button"
            aria-label={date(bar.key) + ", " + bar.count + (bar.count === 1 ? " find" : " finds")}
            aria-pressed={selected === bar.key}
            onClick={() => setSelected(selected === bar.key ? "" : bar.key)}
          >
            <i style={{ height: (bar.count / (4 * step)) * 100 + "%" }} />
            <span className={index % 2 ? styles.offsetLabel : undefined}>{bar.label}</span>
          </button>
        ))}
      </div>
      {detail?.count?<Link className={styles.link} href={"/logbook?foundYearMonth="+detail.key}>View month in Logbook</Link>:null}
      {year && (
        <Link className={styles.link} href={"/logbook?year=" + year}>
          Open {year} logbook <ArrowRight size={15} />
        </Link>
      )}
    </section>
  );
}

function FindBreakdown({ types, byYear }: { types: Bucket[]; byYear: boolean }) {
  const sorted = [...types].sort((a, b) => b.count - a.count);
  const total = sorted.reduce((sum, item) => sum + item.count, 0);
  let edge = 0;
  const stops = sorted.map(({ count }, index) => {
    const start = edge;
    edge += (count / total) * 100;
    return colors[index % colors.length] + " " + start + "% " + edge + "%";
  });
  return (
    <section className="panel">
      <header>
        <h2>{byYear ? "Finds by year" : "Cache types"}</h2>
        <Link href="/stats" className={styles.link}>
          All stats <ArrowRight size={15} />
        </Link>
      </header>
      <div className={styles.breakdown}>
        <div className={styles.ring} style={{ background: "conic-gradient(" + stops.join(",") + ")" }}>
          <div>
            <strong>{types.length}</strong>
            {byYear ? (types.length === 1 ? "Year" : "Years") : types.length === 1 ? "Type" : "Types"}
          </div>
        </div>
        <div className={styles.breakdownList}>
          {sorted.map(({ key, count }, index) => (
            <Link key={key} href={(byYear ? "/logbook?year=" : "/logbook?cacheType=") + encodeURIComponent(key)}>
              <i style={{ background: colors[index % colors.length] }} />
              <span>{key.replace(/ Cache$/, "")}</span>
              <b>{number(count)}</b>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

function Overview({ stats, finds }: { stats: Summary; finds: Find[] | null }) {
  const summary = stats.summaryNumbers;
  const types = stats.cacheTypes?.filter((item) => item.key !== "Unknown") ?? [];
  const countries = stats.countries?.filter((item) => item.key !== "Unknown") ?? [];
  const missing = stats.cacheTypes?.find((item) => item.key === "Unknown")?.count ?? 0;
  const km = missing ? null : stats.distanceStats?.averageDistanceKm;
  const cards = [
    { label: "Total finds", value: stats.totalFinds, icon: MapPin, tone: undefined, href: "/logbook" },
    { label: "Countries", value: countries.length || null, icon: Globe2, tone: styles.countries, href: "/scratch" },
    { label: "Caching days", value: summary?.cachingDays, icon: CalendarDays, tone: styles.days, href: "/stats" },
    { label: "Longest streak", value: stats.streaks?.longest, icon: Flame, tone: styles.streak, href: "/stats" }
  ];
  return (
    <>
      <div className={styles.metrics}>
        {cards.map(({ label, value, icon: Icon, tone, href }) => (
          <Link key={label} href={href}>
            <i className={tone}>
              <Icon size={22} />
            </i>
            <div>
              {label}
              <strong>
                {value == null ? "—" : number(value)}
                {label === "Longest streak" && value != null && <small>{value === 1 ? "day" : "days"}</small>}
              </strong>
            </div>
          </Link>
        ))}
      </div>
      {missing > 0 && (
        <div className={styles.missing}>
          <span>
            {number(missing)} {missing === 1 ? "find has" : "finds have"} no cache type. Import your My Finds GPX to
            fill in missing details.
          </span>
          <Link className={styles.link} href="/upload">
            Import GPX <ArrowRight size={15} />
          </Link>
        </div>
      )}
      <DashboardWidgets grid={styles.grid}>
        {!!stats.findsByMonth?.length && <Activity months={stats.findsByMonth} />}
        {types.length > 0 ? (
          <FindBreakdown types={types} byYear={false} />
        ) : (
          !!stats.findsByYear?.length && <FindBreakdown types={stats.findsByYear} byYear />
        )}
        <section className="panel">
          <header>
            <h2>Recent finds</h2>
            <Link className={styles.link} href="/logbook">
              Logbook <ArrowRight size={15} />
            </Link>
          </header>
          {finds === null ? (
            <p role="status">Loading finds…</p>
          ) : finds.length ? (
            finds.map((find) => (
              <Link className={styles.find} key={find.id} href={"/cache/" + encodeURIComponent(find.gcCode)}>
                <BookOpen className={styles.findIcon} size={18} />
                <div>
                  <b>{find.name}</b>
                  {find.name !== find.gcCode && (
                    <small>{[find.gcCode, find.country].filter(Boolean).join(" · ")}</small>
                  )}
                </div>
                <time>{date(find.foundDate)}</time>
                <ChevronRight className={styles.findArrow} size={16} />
              </Link>
            ))
          ) : (
            <p>Recent finds unavailable. Check your logbook.</p>
          )}
        </section>
        <section className={`panel ${styles.records}`}>
          <header>
            <h2>Personal records</h2>
            <Link className={styles.link} href="/milestones">
              Milestones <ArrowRight size={15} />
            </Link>
          </header>
          {(
            [
              ["Best day", summary?.bestDay],
              ["Best month", summary?.bestMonth]
            ] as const
          ).map(([label, bucket]) => (
            <div key={label}>
              {label}
              <b>{bucket ? number(bucket.count) + " · " + date(bucket.key) : "—"}</b>
            </div>
          ))}
          <div>
            Finds per day<b>{summary?.findsPerDay?.toFixed(2) ?? "—"}</b>
          </div>
          <div>
            Average distance<b>{km == null ? "—" : number(Math.round(km)) + " km"}</b>
          </div>
        </section>
        <NextSteps total={stats.totalFinds} calendar={stats.foundDateMatrix} maintenance={stats.hideStats?.maintenanceQueue?.length}/>
      </DashboardWidgets>
    </>
  );
}

export default function DashboardPage() {
  const [stats, setStats] = useState<Summary | null>(null);
  const [finds, setFinds] = useState<Find[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let generation = 0;
    function load() {
      const current = ++generation;
      setFailed(false);
      void getStatsSummary<Summary>()
        .then((data) => {
          if (generation === current) setStats(data.stats);
        })
        .catch((error) => {
          if (generation === current && !(error instanceof StatsSummaryStaleError)) setFailed(true);
        });
      void apiFetch<{ finds: Find[] }>("/stats/finds?sort=foundAt_desc&limit=4&facets=false")
        .then((data) => {
          if (generation === current) setFinds(data.finds ?? []);
        })
        .catch(() => {
          if (generation === current) setFinds([]);
        });
    }
    const unsubscribe = subscribeStatsSummaryCache(load);
    load();
    return () => {
      generation++;
      unsubscribe();
    };
  }, [attempt]);

  return (
    <AppShell>
      <div className={styles.dashboard}>
        <header className={styles.landscape}>
          <h1>Dashboard</h1>
          <p>
            {stats?.totalFinds === 0 ? "Import your first finds to begin." : "Your geocaching activity at a glance."}
          </p>
          <div className={styles.actions}>
            <Link href="/upload">
              <Upload size={17} />
              Import data
            </Link>
            <Link className={styles.mapAction} href="/map">
              <MapIcon size={17} />
              Open map
            </Link>
          </div>
        </header>
        {failed ? (
          <section className="panel" role="alert">
            Couldn’t load your statistics.{" "}
            <button className="secondary-button" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </section>
        ) : !stats ? (
          <p role="status">Loading your activity…</p>
        ) : stats.totalFinds ? (
          <Overview stats={stats} finds={finds} />
        ) : (
          <section className="panel">
            <Layers />
            <h2>Start your logbook</h2>
            <p>Upload a My Finds GPX or a Pocket Query ZIP to see your map, find history and badges here.</p>
            <Link className={styles.link} href="/upload">
              Choose a file <ArrowRight size={16} />
            </Link>
          </section>
        )}
        {stats && !failed && <AchievementBadges variant="dashboard" stats={stats} />}
      </div>
    </AppShell>
  );
}
