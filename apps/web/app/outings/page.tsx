"use client";
import { progress, earnedBadgeLevels, currentStreak } from "../../lib/progress";
import { useSyncExternalStore, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { officialCacheMilestones, sortFindsChronologically, type TravelPlan } from "@geostats/shared";
import { AppShell } from "../../components/app-shell";
import { CacheMap, type CacheMapPoint as Point } from "../../components/cache-map";
import { currentAccount, subscribeAccount, apiFetch } from "../../lib/api";
import { loadMapPoints } from "../../lib/map-loader";
import { EMPTY_MAP_FILTERS } from "../../lib/map-filters";
import { calendarDays, day, issues, localDay, summary } from "../../lib/history";
import { Journal, type Entry } from "./journal";
import { Groups } from "./groups";

const milestones = officialCacheMilestones();
const tabs = ["Calendar", "Trips", "Year in review", "Journal", "Data quality", "Groups"];
function imageCard(title: string, lines: string[]) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 0, 1080, 1080);
  gradient.addColorStop(0, "#12353c");
  gradient.addColorStop(1, "#095846");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1080, 1080);
  ctx.fillStyle = "#a5efcd";
  ctx.font = "bold 34px sans-serif";
  ctx.fillText("GEOSTATS   /   MY FINDS", 80, 120);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 78px sans-serif";
  ctx.fillText(title, 80, 265, 920);
  lines.forEach((v, i) => {
    ctx.font = "48px sans-serif";
    ctx.fillText(v, 80, 410 + 95 * i, 920);
  });
  const a = document.createElement("a");
  a.href = canvas.toDataURL();
  a.download = "geostats-recap.png";
  a.click();
}
function Report({
  points,
  annual,
  home,
  entries,
}: {
  entries: Entry[];
  points: Point[];
  annual: boolean;
  home?: { latitude: number; longitude: number };
}) {
  const dates = useMemo(() => Array.from(new Set(points.map(day))).reverse(), [points]);
  const [start, from] = useState(dates[0] ?? localDay()),
    [end, to] = useState(start),
    [year, choose] = useState(start.slice(0, 4));
  const [frame, seek] = useState<number | null>(null);
  const selected = useMemo(
    () => points.filter((p) => (annual ? day(p).startsWith(year) : day(p) >= start && day(p) <= end)),
    [annual, points, start, end, year],
  );
  useEffect(() => {
    if (frame === null) return;
    const timer = setTimeout(
      () => seek(frame >= selected.length ? null : frame + Math.max(1, Math.ceil(selected.length / 80))),
      160,
    );
    return () => clearTimeout(timer);
  }, [frame, selected]);
  const s = useMemo(() => summary(selected, home), [selected, home]);
  const previous = points.filter((p) => day(p).startsWith(String(Number(year) - 1))).length;
  const title = annual ? year + " in review" : start + (start !== end ? " – " + end : "");
  const lines = [
    selected.length + " finds · " + s.days + " caching days",
    s.countries + " countries · " + s.counties + " counties",
    "Top type · " + s.type,
    "Longest streak · " + s.longest + " days",
    annual ? "Best month · " + s.month : s.km + " km between finds",
    annual ? previous + " finds the previous year" : "Least frequent D/T · " + s.rare,
  ];
  const oldest = selected.filter((p) => p.hiddenDate).sort((a, b) => a.hiddenDate!.localeCompare(b.hiddenDate!))[0];
  const hardest = selected.filter((p) => p.difficulty).sort((a, b) => b.difficulty! - a.difficulty!)[0];
  const gains = useMemo(() => {
    const before = points.filter((p) => day(p) < (annual ? year + "-01-01" : start));
    const countries = new Set(before.map((p) => p.country));
    const county = (p: Point) => [p.country, p.region, p.county].join("/");
    const counties = new Set(before.map(county));
    return {
      countries: new Set(selected.filter((p) => p.country && !countries.has(p.country)).map((p) => p.country)).size,
      counties: new Set(selected.filter((p) => p.county && !counties.has(county(p))).map(county)).size,
      badges: earnedBadgeLevels(progress(before), progress([...before, ...selected])),
    };
  }, [points, selected, year, annual, start]);
  const included = new Set(selected);
  const markers = points.flatMap((p, i) =>
    milestones.has(i + 1) && included.has(p)
      ? [{ number: i + 1, code: p.gcCode }]
      : [],
  );
  return (
    <section className="panel outing">
      <div className="outing-row">
        {annual ? (
          <label>
            Year
            <select value={year} onChange={(e) => choose(e.target.value)}>
              {Array.from(new Set(dates.map((d) => d.slice(0, 4)))).map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <label>
              Suggested outing
              <select
                value={start}
                onChange={(e) => {
                  from(e.target.value);
                  to(e.target.value);
                }}
              >
                {dates.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
            <label>
              Through
              <input type="date" min={start} value={end} onChange={(e) => to(e.target.value)} />
            </label>
            <Link href={"/outings?tab=Journal&kind=Outing&date=" + start}>Add notes or photo</Link>
          </>
        )}
        <button className="secondary-button" onClick={() => imageCard(title, lines)}>
          Save summary PNG
        </button>
        <button className="text-button" onClick={() => window.print()}>
          Print
        </button>
      </div>
      <h2>{title}</h2>
      <div className="outing-grid">
        {lines.map((line) => (
          <article key={line}>{line}</article>
        ))}
      </div>
      <small>PNG includes the title and six totals above. Distances are straight lines in log order.</small>
      <section className="outing-report">
        <h3>New places</h3>
        <dl className="outing-facts">
          <div><dt>New countries</dt><dd>{gains.countries}</dd></div>
          <div><dt>New counties</dt><dd>{gains.counties}</dd></div>
        </dl>
      </section>
      {gains.badges.length > 0 && (
        <section className="outing-report">
          <h3>Badge levels earned</h3>
          <dl className="outing-badges">
            {gains.badges.map(({ name, description, levels }) => (
              <div key={name}>
                <dt><strong>{name}</strong> <span>{description}</span></dt>
                <dd>{levels.map(level => <span key={level}>{level}</span>)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section className="outing-report">
        <h3>Cache highlights</h3>
        <dl className="outing-facts">
          <div>
            <dt>Oldest cache</dt>
            <dd>{oldest?.name ?? "Unknown"}</dd>
            {oldest && <dd className="outing-context">Placed {oldest.hiddenDate!.slice(0, 10)}</dd>}
          </div>
          <div>
            <dt>Highest difficulty</dt>
            <dd>{hardest?.name ?? "Unknown"}</dd>
            {hardest && <dd className="outing-context">Difficulty {hardest.difficulty} of 5</dd>}
          </div>
          <div><dt>Least common difficulty / terrain</dt><dd>{s.rare}</dd></div>
          {home && <div><dt>Furthest from home</dt><dd>{s.furthest} km</dd></div>}
        </dl>
      </section>
      {markers.length > 0 && (
        <section className="outing-report">
          <h3>Find milestones</h3>
          <ul className="outing-milestones">
            {markers.map(({ number, code }) => (
              <li key={number}>
                <strong>#{number}</strong>
                <Link href={"/cache/" + code}>{code}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {entries
        .filter((e) => e.kind === "Outing" && (annual ? e.day.startsWith(year) : e.day >= start && e.day <= end))
        .map((e) => (
          <p key={e.id}>
            {e.day} · {e.title} · {e.note}{" "}
            <Link href={"/outings?tab=Journal&kind=Outing&date=" + e.day}>Open journal</Link>
          </p>
        ))}
      <button className="secondary-button" onClick={() => seek(frame === null ? 1 : null)}>
        {frame === null ? "Play finds" : "Stop playback"}
      </button>
      <CacheMap points={frame === null ? selected : selected.slice(0, frame)} connect={!annual} />
      <section>
        <h3>Find timeline</h3>
        {selected.map((p, i) => (
          <p key={i}>
            {day(p)} ·{" "}
            <Link href={"/cache/" + p.gcCode}>
              {p.gcCode}{p.name !== p.gcCode && " " + p.name}
            </Link>{" "}
            · {p.county}
          </p>
        ))}
      </section>
    </section>
  );
}
function Calendar({ points, entries, unfound }: { points: Point[]; entries: Entry[]; unfound: Point[] }) {
  const today = localDay(),
    md = today.slice(5);
  const counts = new Map<string, number>();
  for (const p of points) {
    const d = day(p).slice(5);
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const gaps = calendarDays.filter((d) => !counts.has(d));
  const events = unfound.filter(
    (p) => p.cacheType?.toLowerCase().includes("event") && p.hiddenDate && p.hiddenDate.slice(0, 10) >= today,
  );
  return (
    <section className="panel outing">
      <h2>{counts.size} / 366 days filled</h2>
      <p>
        Upcoming gaps ·{" "}
        {[...gaps.filter((d) => d >= md), ...gaps.filter((d) => d < md)].slice(0, 8).join(", ") || "All filled"}
      </p>
      <p>
        On this day · <Link href={"/logbook?foundMonthDay=" + md}>{counts.get(md) ?? 0} finds</Link> ·{" "}
        {points.filter((p) => p.hiddenDate?.slice(5, 10) === md).length} placement anniversaries · current streak{" "}
        {currentStreak(points, today)} days · longest streak {summary(points).longest} days
      </p>
      <div className="outing-row">
        <Link href="/outings?tab=Journal&kind=Trip">Schedule a trip</Link>
        <Link href="/outings?tab=Journal&kind=Reminder">Add a deadline</Link>
        <Link href="/goals">Goals</Link>
      </div>
      {entries
        .filter((e) => e.day >= today && ["Trip", "Reminder", "Maintenance", "Supplies"].includes(e.kind))
        .reverse()
        .map((e) => (
          <p key={e.id}>
            {e.day} · {e.kind} · {e.title} · {e.note}
          </p>
        ))}
      {events.map((p) => (
        <a key={p.id} href={"https://www.geocaching.com/geocache/" + p.gcCode}>
          {p.hiddenDate?.slice(0, 10)} · {p.name} · Verify event date
        </a>
      ))}
      <div className="field-days-key">
        <span><i aria-hidden="true" data-filled="true" />Filled · opens Logbook</span>
        <span><i aria-hidden="true" data-filled="false" />Unfilled · opens Travel</span>
      </div>
      <div className="outing-grid">
        {Array.from({ length: 12 }, (_, i) => (
          <article key={i}>
            <strong>{new Date(2024, i, 1).toLocaleString("en", { month: "long" })}</strong>
            <div className="field-days">
              {calendarDays
                .filter((d) => Number(d.slice(0, 2)) === i + 1)
                .map((d) => (
                  <Link
                    key={d}
                    title={d + " · " + (counts.get(d) ?? 0) + (counts.get(d) === 1 ? " find" : " finds")}
                    aria-label={`${d} · ${counts.has(d) ? "Filled · Open Logbook" : "Unfilled · Open Travel"}`}
                    data-filled={counts.has(d)}
                    href={counts.has(d) ? "/logbook?foundMonthDay=" + d : "/travel"}
                  >
                    {d.slice(3)}
                  </Link>
                ))}
            </div>
          </article>
        ))}
      </div>
      <small>February 29 is included.</small>
    </section>
  );
}
export default function Outings() {
  const account = useSyncExternalStore(subscribeAccount, currentAccount, () => null);
  return <AppShell>{account ? <OutingsContent key={account} /> : <p role="status">Loading your account…</p>}</AppShell>;
}
function OutingsContent() {
  const query = useSearchParams();
  const [tab, setTab] = useState(""),
    [date, setDate] = useState(""),
    [kind, setKind] = useState("DNF"),
    [code, setCode] = useState("");
  const [points, load] = useState<Point[] | null>(null),
    [pool, setPool] = useState<{ points: Point[]; truncated: boolean }>({ points: [], truncated: false }),
    [entries, setEntries] = useState<Entry[]>([]),
    [plans, setPlans] = useState<TravelPlan[]>([]);
  const [error, fail] = useState(""),
    [flag, filter] = useState(""),
    [limit, more] = useState(50);
  const [home, setHome] = useState<{ latitude: number; longitude: number }>();
  function reload() {
    void apiFetch<Entry[]>("/field")
      .then(setEntries)
      .catch(() => fail("Unable to load private journal."));
  }
  useEffect(() => {
    const params = query;
    setTab(tabs.find((t) => t === params.get("tab")) ?? "Calendar");
    setDate(params.get("date") || localDay());
    setKind(
      ["DNF", "Trip", "Outing", "Maintenance", "Supplies", "Reminder"].find((t) => t === params.get("kind")) ?? "DNF",
    );
    setCode(params.get("code") || params.get("title") || "");
  }, [query]);
  useEffect(() => {
    const controller = new AbortController();
    void loadMapPoints("/map/caches", controller.signal, { ...EMPTY_MAP_FILTERS, source: "finds" }, apiFetch)
      .then((data) => {
        if (!controller.signal.aborted)
          load(sortFindsChronologically([...data.points].reverse()));
      })
      .catch(() => {
        if (!controller.signal.aborted) fail("Could not load find history.");
      });
    reload();
    void apiFetch<typeof pool>("/map/unfound")
      .then(setPool)
      .catch(() => fail("Could not load unfound caches."));
    void apiFetch<{ plans: TravelPlan[] }>("/travel-plans")
      .then((r) => setPlans(r.plans))
      .catch(() => fail("Could not load plans."));
    void apiFetch<{ profile: { homeLatitude: number | null; homeLongitude: number | null } }>("/profile")
      .then(({ profile: p }) => {
        if (p?.homeLatitude != null && p.homeLongitude != null)
          setHome({ latitude: Number(p.homeLatitude), longitude: Number(p.homeLongitude) });
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const [solved, setSolved] = useState<Point[]>([]);
  useEffect(() => {
    if (tab === "Data quality" || tab === "Groups")
      void apiFetch<{ points: Point[] }>("/map/mysteries")
        .then((r) => setSolved(r.points))
        .catch(() => fail("Could not compare solved coordinates."));
  }, [tab]);
  const quality = useMemo(() => (tab === "Data quality" && points ? issues(points, localDay()) : []), [tab, points]);
  const finals = new Map(solved.map((p) => [p.gcCode, p]));
  const stale = pool.points.filter(
    (p) => p.listingUpdated && Date.now() - Date.parse(p.listingUpdated) > 180 * 86400000,
  );
  const conflicts = pool.points.filter((p) => {
    const f = finals.get(p.gcCode);
    return (
      f && p.corrected && (Math.abs(f.latitude - p.latitude) > 0.00001 || Math.abs(f.longitude - p.longitude) > 0.00001)
    );
  });
  const matches = quality.filter((r) => !flag || r.flags.includes(flag));
  return (
    <>
      <header className="page-header">
        <h1>Outings</h1>
      </header>
      <div className="outing-row no-print">
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            className={tab === t ? "primary-button" : "secondary-button"}
            onClick={() => {
              setTab(t);
              history.replaceState(null, "", "?tab=" + encodeURIComponent(t));
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {pool.truncated && <p>Event and DNF maps cover the first {pool.points.length} unfound listings.</p>}
      {!points && !error && <p>Loading your history…</p>}
      {points && (
        <>
          {tab === "Calendar" && <Calendar points={points} entries={entries} unfound={pool.points} />}
          {["Trips", "Year in review"].includes(tab) &&
            (points.length ? (
              <Report entries={entries} key={tab} points={points} annual={tab === "Year in review"} home={home} />
            ) : (
              <Link href="/upload">Import your finds to start a recap</Link>
            ))}
          {tab === "Journal" && (
            <Journal
              key={kind + code + date}
              entries={entries}
              reload={reload}
              points={points}
              unfound={pool.points}
              initial={kind}
              date={date}
              code={code}
            />
          )}
          {tab === "Groups" && (
            <Groups
              locations={[...points, ...pool.points, ...solved]}
              plans={plans}
              found={new Set(points.map((p) => p.gcCode))}
            />
          )}
          {tab === "Data quality" && (
            <section className="panel outing">
              <h2>{matches.length} finds to review</h2>
              <details>
                <summary>
                  Unfound sample · {stale.length} records unchanged for 180 days · {conflicts.length} corrected
                  coordinates differ from solved finals
                </summary>
                {conflicts.map((p) => (
                  <p key={p.id}>
                    <Link href="/mysteries">{p.gcCode} · Compare your solution</Link>
                  </p>
                ))}
                {stale.map((p) => (
                  <p key={p.id}>
                    {p.gcCode}{p.name !== p.gcCode && " · " + p.name} · Last record update {p.listingUpdated?.slice(0, 10)}
                  </p>
                ))}
              </details>
              <p>
                Missing locations affect maps and coverage. Missing type and placement dates affect challenges. Repeat
                finds can be intentional. <Link href="/upload">Refresh from GPX</Link>
              </p>
              <div className="outing-row">
                <label>
                  Issue
                  <select value={flag} onChange={(e) => filter(e.target.value)}>
                    <option value="">All issues</option>
                    {Array.from(new Set(quality.flatMap((r) => r.flags))).map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
              </div>
              {matches.slice(0, limit).map(({ p, flags }, i) => (
                <Link key={i} href={"/cache/" + p.gcCode}>
                  {day(p)} · {p.gcCode}{p.name !== p.gcCode && " · " + p.name} — {flags.join(", ")}
                </Link>
              ))}
              {matches.length > limit && (
                <button className="text-button" onClick={() => more(limit + 50)}>
                  Load more
                </button>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}
