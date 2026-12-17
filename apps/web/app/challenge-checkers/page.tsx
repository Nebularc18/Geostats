"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, Clipboard, FileUp, Globe2, Pencil, Play, Plus, Search, Trash2, X } from "lucide-react";
import { clearCheckerSchedule, SchedulerDownload, useCheckerRefresh } from "../../components/checker-refresh";
import { CheckerCapture } from "../../components/checker-capture";
import { AppShell } from "../../components/app-shell";
import { CalendarGrid, type CalendarGridData } from "../../components/calendar-grid";
import { apiFetch } from "../../lib/api";
import { copyText } from "../../lib/copy-text";

type Rule =
  | { type: "PROJECT_GC_SCRIPT"; script: string; config: string; data?: string }
  | { type: "TOTAL_FINDS"; minimum: number }
  | { type: "CACHE_TYPE"; cacheTypeId: string; cacheTypeLabel: string; minimum: number }
  | { type: "LOCATION"; field: "country" | "region" | "county"; value: string; country?: string; region?: string; minimum: number }
  | { type: "CALENDAR_DAYS"; minimum: number }
  | { type: "DIFFICULTY_TERRAIN"; minimum: number }
  | { type: "CACHE_SIZE"; size: string; minimum: number }
  | { type: "FIND_STREAK"; minimum: number }
  | { type: "PLACED_MONTHS"; minimum: number }
  | { type: "MONTH_OF_YEAR"; month: number; minimum: number }
  | { type: "WEEKDAY"; weekday: number; minimum: number }
  | { type: "DIFFICULTY_RATING"; rating: number; minimum: number }
  | { type: "TERRAIN_RATING"; rating: number; minimum: number }
  | { type: "FAVORITE_POINTS"; minimumFavoritePoints: number; minimum: number }
  | { type: "ATTRIBUTE"; attributeId: string; attributeLabel: string; minimum: number }
  | { type: "PROJECT_GC_NUMBER"; minimum: number; filters: Array<Record<string, unknown>>; filterLabel: string }
  | { type: "CALENDAR_FILL"; minimum: number; perDay: number; allowLeapDaySkip: boolean; filters: Array<Record<string, unknown>>; filterLabel: string }
  | { type: "COUNTRIES"; minimum: number; findsPerCountry: number; findsTotal: number; bookmarkExclusionsUnavailable: boolean; filters: Array<Record<string, unknown>>; filterLabel: string; excludedGcCodes: string[]; excludeSelf: boolean }
  | { type: "DISTINCT_TYPES"; minimum: number; filters: Array<Record<string, unknown>>; filterLabel: string }
  | { type: "MONTHLY_ATTRIBUTE"; months: Array<{ month: number; minimum: number }>; overallMinimum: number; attributeId: string; attributeLabel: string; filters: Array<Record<string, unknown>>; filterLabel: string; excludedGcCodes: string[]; excludeSelf: boolean }
  | { type: "BIRTHDAY"; minimumCaches: number; minAge: number; maxAge: number; minimumTotalAge: number; minimumDifferentAges: number; uniqueDates: boolean; filters: Array<Record<string, unknown>>; filterLabel: string }
  | { type: "ALPHABET"; letters: string[]; field: "cache_name" | "county"; filters: Array<Record<string, unknown>>; filterLabel: string };
type Checker = { id: string; name: string; gcCode: string | null; description: string | null; rules: Rule[]; publicSlug: string | null; publishedAt: string | null; updatedAt: string };
type Evidence = { date: string; gcCode: string; name: string };
type Result = { found?:boolean; passed: boolean; username: string; checkedAt: string; dataUpdatedAt: string | null; proofText: string; rules: Array<{ label: string; current: number; required: number; progressFraction?: number; passed: boolean; detail: string; evidence: Evidence[]; evidenceLimited: boolean; calendar?: CalendarGridData }> };
type LocationCountry = { name: string; regions: Array<{ name: string; counties: string[] }> };
type CacheTypeOption = { id: string; label: string; aliases: string[]; imported: boolean };
type AttributeOption = { id: string; label: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const RATINGS = Array.from({ length: 9 }, (_, index) => 1 + index / 2);

function defaultRule(type: Rule["type"]): Rule {
  if (type === "PROJECT_GC_SCRIPT") throw new Error("Import a Lua script first");
  if (type === "PROJECT_GC_NUMBER") return { type, minimum: 1, filters: [{}], filterLabel: "all finds" };
  if (type === "CALENDAR_FILL") return { type, minimum: 366, perDay: 1, allowLeapDaySkip: false, filters: [{}], filterLabel: "all finds" };
  if (type === "COUNTRIES") return { type, minimum: 3, findsPerCountry: 1, findsTotal: 1, filters: [{ excludedCacheTypeIds: ["12"] }], filterLabel: "excluding Locationless Cache", excludedGcCodes: [], excludeSelf: true, bookmarkExclusionsUnavailable: true };
  if (type === "DISTINCT_TYPES") return { type, minimum: 10, filters: [{}], filterLabel: "all finds" };
  if (type === "MONTHLY_ATTRIBUTE") return { type, months: MONTHS.map((_, monthIndex) => ({ month: monthIndex + 1, minimum: 1 })), overallMinimum: 12, attributeId: "", attributeLabel: "Select an attribute", filters: [{}], filterLabel: "all finds", excludedGcCodes: [], excludeSelf: true };
  if (type === "BIRTHDAY") return { type, minimumCaches: 1, minAge: 1, maxAge: 100, minimumTotalAge: 0, minimumDifferentAges: 0, uniqueDates: false, filters: [{}], filterLabel: "all finds" };
  if (type === "ALPHABET") return { type, letters: "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""), field: "cache_name", filters: [{}], filterLabel: "all finds" };
  if (type === "CACHE_TYPE") return { type, cacheTypeId: "2", cacheTypeLabel: "Traditional Cache", minimum: 100 };
  if (type === "LOCATION") return { type, field: "country", value: "", minimum: 1 };
  if (type === "CALENDAR_DAYS") return { type, minimum: 365 };
  if (type === "DIFFICULTY_TERRAIN") return { type, minimum: 81 };
  if (type === "CACHE_SIZE") return { type, size: "Micro", minimum: 100 };
  if (type === "FIND_STREAK") return { type, minimum: 30 };
  if (type === "PLACED_MONTHS") return { type, minimum: 100 };
  if (type === "MONTH_OF_YEAR") return { type, month: 1, minimum: 100 };
  if (type === "WEEKDAY") return { type, weekday: 1, minimum: 100 };
  if (type === "DIFFICULTY_RATING" || type === "TERRAIN_RATING") return { type, rating: 1, minimum: 100 };
  if (type === "FAVORITE_POINTS") return { type, minimumFavoritePoints: 10, minimum: 1 };
  if (type === "ATTRIBUTE") return { type, attributeId: "", attributeLabel: "Select an attribute", minimum: 1 };
  return { type, minimum: 1000 };
}

let nextDraftRuleId = 1;
type DraftRule = { id: string; rule: Rule | { type: "" } };
function makeDraftRule(rule: DraftRule["rule"] = { type: "" }): DraftRule {
  return { id: `rule-${nextDraftRuleId++}`, rule };
}

export default function ChallengeCheckersPage() {
  const [checkers, setCheckers] = useState<Checker[]>([]);
  const [name, setName] = useState("");
  const [gcCode, setGcCode] = useState("");
  const [description, setDescription] = useState("");
  const [rules, setRules] = useState<DraftRule[]>(() => [makeDraftRule()]);
  const [invalidExclusions, setInvalidExclusions] = useState<Record<string, string[]>>({});
  const [results, setResults] = useState<Record<string, Result>>({});
  const [locationCountries, setLocationCountries] = useState<LocationCountry[]>([]);
  const [cacheTypes, setCacheTypes] = useState<CacheTypeOption[]>([]);
  const [cacheSizes, setCacheSizes] = useState<string[]>([]);
  const [attributes, setAttributes] = useState<AttributeOption[]>([]);
  const [regionCatalogs, setRegionCatalogs] = useState<Record<string, string[]>>({});
  const [countyCatalogs, setCountyCatalogs] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [accountUsername, setAccountUsername] = useState("");
  const [checkerSearch, setCheckerSearch] = useState("");
  const [checkerSort, setCheckerSort] = useState("updated-desc");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [showProjectGcImport, setShowProjectGcImport] = useState(false);
  const [projectGcImported, setProjectGcImported] = useState(false);
  const [readingLuaFile, setReadingLuaFile] = useState(false);
  const [formGeneration, setFormGeneration] = useState(0);
  const [projectGcScript, setProjectGcScript] = useState("");
  const [projectGcData, setProjectGcData] = useState("");
  const [projectGcConfig, setProjectGcConfig] = useState("");
  const [projectGcSummary, setProjectGcSummary] = useState("");
  const formSectionRef = useRef<HTMLElement>(null);
  const projectGcRequestVersionRef = useRef(0);

  const applyRefresh = useCallback((saved: Checker, result: Result | null) => {
    setCheckers(current => current.map(item => item.id === saved.id ? saved : item));
    setResults(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== saved.id)));
    if (result) setResults(current => ({ ...current, [saved.id]: result }));
    else setError("Snapshot refreshed, but the checker could not run.");
  }, []);
  const refreshControl = useCheckerRefresh(checkers, !!editingId || showProjectGcImport || busy !== null, applyRefresh);

  async function load() {
    const [checkerData, locationData, catalog] = await Promise.all([
      apiFetch<{ checkers: Checker[]; username: string }>("/challenge-checkers"),
      apiFetch<{ countries: LocationCountry[] }>("/challenge-checkers/locations"),
      apiFetch<{ cacheTypes: CacheTypeOption[]; sizes: string[]; attributes: AttributeOption[] }>("/challenge-checkers/catalog")
    ]);
    setCheckers(checkerData.checkers);
    setSelectedIds((current) => new Set([...current].filter((id) => checkerData.checkers.some((checker) => checker.id === id))));
    setAccountUsername(checkerData.username);
    setLocationCountries(locationData.countries);
    setCacheTypes(catalog.cacheTypes);
    setCacheSizes(catalog.sizes);
    setAttributes(catalog.attributes);
  }

  useEffect(() => { void load().catch((cause) => setError(cause.message)); }, []);

  function replaceRule(ruleId: string, rule: Rule) {
    setRules((current) => current.map((entry) => entry.id === ruleId ? { ...entry, rule } : entry));
    if (rule.type !== "COUNTRIES" && rule.type !== "MONTHLY_ATTRIBUTE") {
      setInvalidExclusions((current) => {
        if (!(ruleId in current)) return current;
        const next = { ...current };
        delete next[ruleId];
        return next;
      });
    }
  }

  function removeRule(ruleId: string) {
    setRules((current) => current.filter((entry) => entry.id !== ruleId));
    setInvalidExclusions((current) => {
      if (!(ruleId in current)) return current;
      const next = { ...current };
      delete next[ruleId];
      return next;
    });
  }

  async function loadLocationCatalog(country: string, region?: string) {
    if (!country) return;
    const key = `${country}\u0000${region ?? ""}`;
    if (region ? countyCatalogs[key] : regionCatalogs[country]) return;
    try {
      const query = new URLSearchParams({ country });
      if (region) query.set("region", region);
      const data = await apiFetch<{ regions: string[]; counties: string[] }>(`/challenge-checkers/location-catalog?${query}`);
      if (region) setCountyCatalogs((current) => ({ ...current, [key]: data.counties }));
      else setRegionCatalogs((current) => ({ ...current, [country]: data.regions }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load location choices");
    }
  }

  function resetForm() {
    projectGcRequestVersionRef.current += 1;
    setShowProjectGcImport(false);
    setProjectGcScript(""); setProjectGcConfig(""); setProjectGcData("");
    setName(""); setGcCode(""); setDescription(""); setRules([makeDraftRule()]); setInvalidExclusions({}); setEditingId(null); setProjectGcSummary(""); setProjectGcImported(false); setReadingLuaFile(false); setFormGeneration((g) => g + 1);
    setBusy((current) => (current === "project-gc-import" ? null : current));
  }

  const allInvalidExclusions = Object.values(invalidExclusions).flat();

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (showProjectGcImport && !projectGcImported) {
      setError("Translate the Project-GC script with “Use imported rules” before saving, or close the importer to build manual rules.");
      return;
    }
    if (rules.some(({ rule }) => !rule.type)) {
      setError("Choose a rule for each row before saving.");
      return;
    }
    if (allInvalidExclusions.length > 0) {
      setError(`Fix invalid excluded GC code${allInvalidExclusions.length === 1 ? "" : "s"} before saving: ${allInvalidExclusions.join(", ")}`);
      return;
    }
    setBusy("save"); setError("");
    try {
      const saved = await apiFetch<{ checker: Checker }>(editingId ? `/challenge-checkers/${editingId}` : "/challenge-checkers", { method: editingId ? "PATCH" : "POST", body: JSON.stringify({ name, gcCode, description, rules: rules.map((entry) => entry.rule) }) });
      if (editingId) setResults((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== editingId)));
      resetForm();
      await load();
      if (projectGcImported || rules[0]?.rule.type === "PROJECT_GC_SCRIPT") await run(saved.checker);
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Could not ${editingId ? "update" : "create"} checker`); }
    finally { setBusy(null); }
  }

  async function importProjectGc() {
    const requestVersion = ++projectGcRequestVersionRef.current;
    setBusy("project-gc-import"); setError(""); setProjectGcSummary(""); setProjectGcImported(false);
    try {
      const imported = await apiFetch<{ rules: Rule[]; summary: string }>("/challenge-checkers/import-project-gc", {
        method: "POST",
        body: JSON.stringify({ script: projectGcScript, config: projectGcConfig, data: projectGcData.trim() })
      });
      if (requestVersion !== projectGcRequestVersionRef.current) return;
      setRules(imported.rules.map((rule) => makeDraftRule(rule)));
      setInvalidExclusions({});
      setFormGeneration((g) => g + 1);
      setProjectGcImported(true);
      setProjectGcSummary(imported.summary);
    } catch (cause) {
      if (requestVersion !== projectGcRequestVersionRef.current) return;
      setError(cause instanceof Error ? cause.message : "Could not import the Project-GC script");
    } finally {
      if (requestVersion === projectGcRequestVersionRef.current) setBusy(null);
    }
  }

  function edit(checker: Checker) {
    projectGcRequestVersionRef.current += 1;
    const custom = checker.rules[0]?.type === "PROJECT_GC_SCRIPT" ? checker.rules[0] : undefined;
    setProjectGcScript(custom?.script ?? "");
    setProjectGcData(custom?.data ?? "");
    setProjectGcConfig(custom?.config ?? "");
    setProjectGcSummary("");
    setEditingId(checker.id);
    setName(checker.name);
    setGcCode(checker.gcCode ?? "");
    setDescription(checker.description ?? "");
    setRules(checker.rules.map((rule) => makeDraftRule({ ...rule })));
    setInvalidExclusions({});
    setFormGeneration((g) => g + 1);
    setShowProjectGcImport(false);
    setProjectGcImported(false);
    setReadingLuaFile(false);
    setBusy((current) => (current === "project-gc-import" ? null : current));
    setError("");
    window.requestAnimationFrame(() => formSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function run(checker: Checker) {
    setBusy(checker.id); setError("");
    try {
      const result = await apiFetch<Result>(`/challenge-checkers/${checker.id}/run`, { method: "POST" });
      setResults((current) => ({ ...current, [checker.id]: result }));
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not run checker"); }
    finally { setBusy(null); }
  }

  async function runMany(targets: Checker[]) {
    if (!targets.length) return;
    setBusy("batch"); setError(""); setBatchProgress({ done: 0, total: targets.length });
    const failures: string[] = [];
    let nextIndex = 0;
    let completed = 0;
    async function worker() {
      while (nextIndex < targets.length) {
        const checker = targets[nextIndex++];
        try {
          const result = await apiFetch<Result>(`/challenge-checkers/${checker.id}/run`, { method: "POST" });
          setResults((current) => ({ ...current, [checker.id]: result }));
        } catch {
          failures.push(checker.gcCode ?? checker.name);
        } finally {
          completed += 1;
          setBatchProgress({ done: completed, total: targets.length });
        }
      }
    }
    try {
      // Each owner has one Lua worker. Keep ordinary batches parallel.
      const scripts = targets.filter(checker => checker.rules.some(rule => rule.type === "PROJECT_GC_SCRIPT"));
      if (scripts.length > 1) await worker();
      else await Promise.all(Array.from({ length: Math.min(2, targets.length) }, () => worker()));
      if (failures.length) setError(`Could not run ${failures.length} checker${failures.length === 1 ? "" : "s"}: ${failures.join(", ")}`);
    } finally {
      setBusy(null); setBatchProgress(null);
    }
  }

  async function publish(checker: Checker) {
    setBusy(checker.id); setError("");
    try {
      await apiFetch(`/challenge-checkers/${checker.id}/publish`, { method: "PATCH", body: JSON.stringify({ published: !checker.publishedAt }) });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update sharing"); }
    finally { setBusy(null); }
  }

  async function remove(checker: Checker) {
    if (!window.confirm(`Delete “${checker.name}”?`)) return;
    await apiFetch(`/challenge-checkers/${checker.id}`, { method: "DELETE" });
    clearCheckerSchedule(checker.id);
    if (editingId === checker.id) resetForm();
    await load();
  }

  async function copy(value: string, key: string) {
    const success = await copyText(value);
    if (!success) { setError("Could not copy automatically. Select the text and press Ctrl+C."); return; }
    setCopied(key); window.setTimeout(() => setCopied(""), 1600);
  }

  function shareUrl(checker: Checker) { return `${window.location.origin}/challenge/${encodeURIComponent(accountUsername)}/${encodeURIComponent(checker.gcCode!)}`; }

  const [stage,setStage]=useState("")
  function progressOf(result?:Result){
    if(!result)return "Not run"
    if(result.passed)return result.found?"Completed":"Qualified"
    return result.rules.every(r=>r.passed || (r.progressFraction ?? r.current / r.required) >= 0.8)?"Almost there":"In progress"
  }
  const visibleCheckers = useMemo(() => {
    const query = checkerSearch.trim().toLocaleLowerCase();
    const filtered = query ? checkers.filter((checker) => [checker.gcCode, checker.name, checker.description].some((value) => value?.toLocaleLowerCase().includes(query))) : [...checkers];
    return filtered.filter(c=>!stage||progressOf(results[c.id])===stage).sort((left, right) => {
      if (checkerSort === "name-asc") return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
      if (checkerSort === "code-asc") return (left.gcCode ?? "").localeCompare(right.gcCode ?? "", undefined, { sensitivity: "base", numeric: true });
      if (checkerSort === "status") {
        const rank = (checker: Checker) => results[checker.id]?.passed === true ? 0 : results[checker.id]?.passed === false ? 1 : 2;
        return rank(left) - rank(right) || left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
      }
      return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
    });
  }, [checkerSearch, checkerSort, checkers, results,stage]);

  function toggleSelected(id: string) {
    setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  const selectedCheckers = checkers.filter((checker) => selectedIds.has(checker.id));
  const allVisibleSelected = visibleCheckers.length > 0 && visibleCheckers.every((checker) => selectedIds.has(checker.id));

  return <AppShell>
    <header className="page-header"><div><p className="eyebrow">Proof from your own data</p><h1>Challenge Checkers</h1></div></header>
    <div className="challenge-notice"><strong>Independent checker</strong><span>Geostats can validate and share your imported-data result, but Project-GC remains the checker accepted for newly published challenge caches on Geocaching.com.</span></div>

    <section className="panel" ref={formSectionRef}>
      <div className="challenge-form-heading"><div><h2>{editingId ? "Edit checker" : "Create a checker"}</h2><p className="muted">Choose the rules from the cache listing or import a supported Project-GC script. The GC code alone does not set the rules.</p></div><button className="ghost-button challenge-small-button" type="button" onClick={() => { projectGcRequestVersionRef.current += 1; setReadingLuaFile(false); setBusy((current) => (current === "project-gc-import" ? null : current)); setShowProjectGcImport((current) => !current); setProjectGcImported(false); setInvalidExclusions({}); setFormGeneration((g) => g + 1); }}><FileUp size={17} />{showProjectGcImport ? "Close importer" : "Import from Project-GC"}</button></div>
      {showProjectGcImport && <div className="challenge-project-gc-import">
        <div><h3>Import a Project-GC checker</h3><p className="muted">Paste a Lua checker. If it uses a tag, add its JSON below or append <code>TAG CONFIG:</code> on a new line followed by the JSON. Custom scripts run in isolation using your imported finds. Some Project-GC services are unavailable.</p></div>
        <label>Lua script<textarea disabled={busy === "project-gc-import" || readingLuaFile} value={projectGcScript} onChange={(event) => { projectGcRequestVersionRef.current += 1; setProjectGcScript(event.target.value); setProjectGcImported(false); setProjectGcSummary(""); }} placeholder="Paste the Project-GC Lua script…" rows={9} /></label>
        <label className="challenge-file-button"><span>Or choose a .lua file</span><input type="file" disabled={busy === "project-gc-import" || readingLuaFile} accept=".lua,text/plain" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; const fileReadVersion = ++projectGcRequestVersionRef.current; setProjectGcImported(false); setProjectGcSummary(""); setReadingLuaFile(true); void file.text().then((text) => { if (fileReadVersion !== projectGcRequestVersionRef.current) return; setProjectGcScript(text); }).catch(() => { if (fileReadVersion !== projectGcRequestVersionRef.current) return; setError("Could not read the Lua file"); }).finally(() => { if (fileReadVersion === projectGcRequestVersionRef.current) setReadingLuaFile(false); }); }} /></label>
        <label>Project-GC tag config <small>JSON, if required</small><textarea disabled={busy === "project-gc-import" || readingLuaFile} value={projectGcConfig} onChange={(event) => { projectGcRequestVersionRef.current += 1; setProjectGcConfig(event.target.value); setProjectGcImported(false); setProjectGcSummary(""); }} rows={3} spellCheck={false} /></label>
        <details>
          <summary>Checker data · souvenirs, bookmark lists and elevation rankings {projectGcData.trim() && "(attached)"}</summary>
          <CheckerCapture key={editingId ?? "new"} data={projectGcData} source={projectGcScript+" "+projectGcConfig} disabled={busy !== null || readingLuaFile} onChange={(value) => {
            projectGcRequestVersionRef.current += 1;
            setProjectGcData(value);
            setProjectGcImported(false);
            setProjectGcSummary("");
          }} />
          <p className="muted">Or paste JSON for the data this checker needs. After saving, enable daily refresh for supported sources on the checker card. Use a complete comparison catalog for rankings, including caches you haven’t found.</p>
          <label>Private checker data<textarea rows={7} spellCheck={false} maxLength={750000} disabled={busy === "project-gc-import" || readingLuaFile}
            value={projectGcData} onChange={(event) => {
              projectGcRequestVersionRef.current += 1;
              setProjectGcData(event.target.value);
              setProjectGcImported(false);
              setProjectGcSummary("");
            }} /></label>
          <details><summary>JSON example · omit unused sections</summary>
            <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify({
              souvenirs: [{ title: "Example", date_discovered: "2025-01-01" }],
              bookmarks: { BMEXAMPLE: ["GCABC", "GCDEF"] },
              ranking: { country: "Example", complete: true, caches: [
                { gccode: "GCABC", country: "Example", elevation: 120, archived: false, disabled: false }
              ] }
            }, null, 2)}</pre>
          </details>
        </details>
        <div className="challenge-actions"><button className="ghost-button challenge-small-button" type="button" disabled={busy !== null || readingLuaFile || !projectGcScript.trim()} onClick={() => void importProjectGc()}><FileUp size={17} />{busy === "project-gc-import" ? "Importing…" : readingLuaFile ? "Reading file…" : "Use imported rules"}</button>{projectGcSummary && <span className="challenge-import-success"><Check size={16} />Imported {projectGcSummary}</span>}</div>
      </div>}
      <form className="form" onSubmit={save}>
        <div className="challenge-form-grid">
          <label>Name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="365-day calendar challenge" /></label>
          <label>Challenge GC code<input required maxLength={20} value={gcCode} onChange={(event) => setGcCode(event.target.value.toUpperCase())} placeholder="GC12345" /></label>
        </div>
        <label>Description <small>Optional note shown on the public result</small><textarea className="compact-textarea" rows={2} maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="The challenge requirements…" /></label>
        {showProjectGcImport
          ? <div className="challenge-rules">
            {projectGcImported
              ? rules.map(({ id: ruleId, rule }) => rule.type === "PROJECT_GC_SCRIPT"
                ? <div className="challenge-rule" key={ruleId}>Custom script · Runs automatically when you save.</div>
                : rule.type !== "COUNTRIES" && rule.type !== "PROJECT_GC_NUMBER" && rule.type !== "CALENDAR_FILL" && rule.type !== "DISTINCT_TYPES" && rule.type !== "MONTHLY_ATTRIBUTE" && rule.type !== "BIRTHDAY" && rule.type !== "ALPHABET" ? null : <div className="challenge-rule" key={ruleId}>
                <div className="challenge-imported-filter"><span>{rule.type === "COUNTRIES" ? "Imported Project-GC countries" : rule.type === "CALENDAR_FILL" ? "Imported Project-GC calendar" : rule.type === "DISTINCT_TYPES" ? "Imported Project-GC matrix" : rule.type === "MONTHLY_ATTRIBUTE" ? "Imported Project-GC monthly" : rule.type === "BIRTHDAY" ? "Imported Project-GC birthday" : rule.type === "ALPHABET" ? "Imported Project-GC alphabet" : "Imported Project-GC count"}</span><strong>{rule.type === "MONTHLY_ATTRIBUTE" ? `${rule.attributeLabel} · ${rule.filterLabel}` : rule.type === "COUNTRIES" ? `${rule.findsPerCountry} finds per country · ${rule.findsTotal} total finds · ${rule.filterLabel}` : rule.type === "BIRTHDAY" ? `${rule.minimumCaches} birthday finds (age ${rule.minAge}–${rule.maxAge}) · ${rule.filterLabel}` : rule.type === "ALPHABET" ? `${rule.letters.length} letters (${rule.field === "county" ? "county" : "cache name"}) · ${rule.filterLabel}` : rule.filterLabel}</strong><small>Re-import the script to change these filters.</small></div>
                {(rule.type === "COUNTRIES" || rule.type === "MONTHLY_ATTRIBUTE") && (
                  <ExcludedGcInput
                    key={`imp-${ruleId}-${formGeneration}`}
                    codes={rule.excludedGcCodes}
                    onChange={(excludedGcCodes, invalid) => {
                      replaceRule(ruleId, { ...rule, excludedGcCodes });
                      setInvalidExclusions((current) => ({ ...current, [ruleId]: invalid }));
                    }}
                  />
                )}
                {rule.type === "MONTHLY_ATTRIBUTE"
                  ? <label>Required months<input type="number" min={1} max={rule.months.length} required value={rule.overallMinimum} onChange={(event) => replaceRule(ruleId, { ...rule, overallMinimum: Number(event.target.value) })} /></label>
                  : rule.type === "BIRTHDAY"
                    ? <label>Required birthday caches<input type="number" min={1} max={1000000} required value={rule.minimumCaches} onChange={(event) => replaceRule(ruleId, { ...rule, minimumCaches: Number(event.target.value) })} /></label>
                    : rule.type === "ALPHABET"
                      ? null
                      : <label>Required<input type="number" min={1} max={rule.type === "CALENDAR_FILL" ? 366 : rule.type === "DISTINCT_TYPES" ? 100 : 1000000} required value={rule.minimum} onChange={(event) => replaceRule(ruleId, { ...rule, minimum: Number(event.target.value) })} /></label>}
              </div>)
              : <p className="muted">Paste the Lua script and tag config above, then choose “Use imported rules”. The manual rule builder stays hidden while importing.</p>}
          </div>
          : <div className="challenge-rules">
          {rules.map(({ id: ruleId, rule }) => <div className="challenge-rule" key={ruleId}>
            <label>Rule type<select required value={rule.type} onChange={(event) => replaceRule(ruleId, defaultRule(event.target.value as Rule["type"]))}>
              {rule.type === "PROJECT_GC_SCRIPT" && <option value="PROJECT_GC_SCRIPT">Custom Lua script</option>}
              {rule.type === "PROJECT_GC_NUMBER" && <option value="PROJECT_GC_NUMBER">Imported Project-GC count</option>}
              <option value="CALENDAR_FILL">Calendar with a daily minimum</option>
              <option value="" disabled>Choose a rule…</option>
              <option value="COUNTRIES">Distinct countries</option>
              <option value="DISTINCT_TYPES">Distinct cache types</option>
              <option value="MONTHLY_ATTRIBUTE">Attribute by month</option>
              <option value="BIRTHDAY">Cache birthdays</option>
              <option value="ALPHABET">Alphabet</option>
              <option value="TOTAL_FINDS">Total finds</option>
              <option value="CACHE_TYPE">Finds by cache type</option>
              <option value="CACHE_SIZE">Finds by cache size</option>
              <option value="LOCATION">Finds in a location</option>
              <option value="CALENDAR_DAYS">Unique calendar days</option>
              <option value="FIND_STREAK">Longest find streak</option>
              <option value="PLACED_MONTHS">Unique placement months</option>
              <option value="MONTH_OF_YEAR">Finds in a calendar month</option>
              <option value="WEEKDAY">Finds on a weekday</option>
              <option value="DIFFICULTY_TERRAIN">Difficulty/terrain grid</option>
              <option value="DIFFICULTY_RATING">Finds by difficulty</option>
              <option value="TERRAIN_RATING">Finds by terrain</option>
              <option value="FAVORITE_POINTS">Finds by Favorite points</option>
              <option value="ATTRIBUTE">Finds with an attribute</option>
            </select></label>
            {rule.type === "CACHE_TYPE" && <label>Cache type<select value={rule.cacheTypeId} onChange={(event) => { const selected = cacheTypes.find((type) => type.id === event.target.value); replaceRule(ruleId, { ...rule, cacheTypeId: event.target.value, cacheTypeLabel: selected?.label ?? event.target.selectedOptions[0]?.text ?? event.target.value }); }}>{cacheTypes.map((type) => <option value={type.id} key={type.id}>{type.label}{type.imported ? " · imported" : ""}</option>)}</select></label>}
            {rule.type === "CACHE_SIZE" && <label>Cache size<select value={rule.size} onChange={(event) => replaceRule(ruleId, { ...rule, size: event.target.value })}>{cacheSizes.map((size) => <option key={size}>{size}</option>)}</select></label>}
            {rule.type === "LOCATION" && <LocationRuleFields rule={rule} countries={locationCountries} regionCatalogs={regionCatalogs} countyCatalogs={countyCatalogs} loadCatalog={loadLocationCatalog} onChange={(nextRule) => replaceRule(ruleId, nextRule)} />}
            {rule.type === "MONTH_OF_YEAR" && <label>Month<select value={rule.month} onChange={(event) => replaceRule(ruleId, { ...rule, month: Number(event.target.value) })}>{MONTHS.map((month, monthIndex) => <option value={monthIndex + 1} key={month}>{month}</option>)}</select></label>}
            {rule.type === "WEEKDAY" && <label>Weekday<select value={rule.weekday} onChange={(event) => replaceRule(ruleId, { ...rule, weekday: Number(event.target.value) })}>{WEEKDAYS.map((weekday, weekdayIndex) => <option value={weekdayIndex} key={weekday}>{weekday}</option>)}</select></label>}
            {(rule.type === "DIFFICULTY_RATING" || rule.type === "TERRAIN_RATING") && <label>{rule.type === "DIFFICULTY_RATING" ? "Difficulty" : "Terrain"}<select value={rule.rating} onChange={(event) => replaceRule(ruleId, { ...rule, rating: Number(event.target.value) })}>{RATINGS.map((rating) => <option value={rating} key={rating}>{rating.toFixed(1)}</option>)}</select></label>}
            {rule.type === "FAVORITE_POINTS" && <label>Favorite points per cache<input type="number" min={1} max={1000000} required value={rule.minimumFavoritePoints} onChange={(event) => replaceRule(ruleId, { ...rule, minimumFavoritePoints: Number(event.target.value) })} /></label>}
            {(rule.type === "ATTRIBUTE" || rule.type === "MONTHLY_ATTRIBUTE") && <label>Positive attribute<select required value={rule.attributeId} onChange={(event) => { const selected = attributes.find((attribute) => attribute.id === event.target.value); replaceRule(ruleId, { ...rule, attributeId: event.target.value, attributeLabel: selected?.label ?? event.target.value }); }}><option value="" disabled>Select an attribute</option>{rule.attributeId && !attributes.some((attribute) => attribute.id === rule.attributeId) && <option value={rule.attributeId}>{rule.attributeLabel}</option>}{attributes.map((attribute) => <option value={attribute.id} key={attribute.id}>{attribute.label}</option>)}</select></label>}
            {rule.type === "PROJECT_GC_SCRIPT" && <small>Open the Project-GC importer to review or replace this script and tag.</small>}
            {rule.type === "PROJECT_GC_NUMBER" && <div className="challenge-imported-filter"><span>Imported filters</span><strong>{rule.filterLabel}</strong><small>Re-import the script to change these filters.</small></div>}
            {rule.type === "CALENDAR_FILL" && <>
              <label>Finds per date<input type="number" required min={1} max={1000000} value={rule.perDay} onChange={(event) => replaceRule(ruleId, { ...rule, perDay: Number(event.target.value) })} /></label>
              <label>February 29<select value={rule.allowLeapDaySkip ? "skip" : "count"} onChange={(event) => replaceRule(ruleId, { ...rule, allowLeapDaySkip: event.target.value === "skip" })}>
                <option value="count">Count normally</option><option value="skip">Optional at 366 dates</option>
              </select></label>
            </>}
            {rule.type === "COUNTRIES" && <>
              <label>Finds per country<input required type="number" min={1} max={1000000} value={rule.findsPerCountry} onChange={(event) => replaceRule(ruleId, { ...rule, findsPerCountry: Number(event.target.value) })} /></label>
              <label>Minimum total finds<input required type="number" min={1} max={1000000} value={rule.findsTotal} onChange={(event) => replaceRule(ruleId, { ...rule, findsTotal: Number(event.target.value) })} /></label>
              <small>{rule.filterLabel}. The challenge cache itself is excluded.</small>
            </>}
            {(rule.type === "CALENDAR_FILL" || rule.type === "DISTINCT_TYPES" || rule.type === "MONTHLY_ATTRIBUTE" || rule.type === "BIRTHDAY" || rule.type === "ALPHABET") && <small>Eligible finds · {rule.filterLabel}</small>}
            {rule.type === "MONTHLY_ATTRIBUTE" && <details>
              <summary>Monthly targets ({rule.months.length})</summary>
              {rule.months.map(({ month, minimum }) => <label key={month}>{MONTHS[month - 1]}
                <input type="number" min={1} required max={1000000} value={minimum} onChange={(event) => replaceRule(ruleId, {
                  ...rule, months: rule.months.map((entry) => entry.month === month ? { month, minimum: Number(event.target.value) } : entry)
                })} />
              </label>)}
              <small>{rule.excludeSelf ? "Challenge cache excluded" : "Challenge cache eligible unless listed below"}</small>
            </details>}
            {rule.type === "BIRTHDAY" && <>
              {(["minAge", "maxAge", "minimumTotalAge", "minimumDifferentAges"] as const).map((field) => <label key={field}>
                {{ minAge: "Youngest age", maxAge: "Oldest age", minimumTotalAge: "Minimum combined age", minimumDifferentAges: "Different ages required" }[field]}
                <input type="number" required min={field === "maxAge" ? rule.minAge : 0} max={field === "minimumTotalAge" ? 1000000000 : field === "minimumDifferentAges" ? 366 : 999}
                  value={rule[field]} onChange={(event) => replaceRule(ruleId, { ...rule, [field]: Number(event.target.value) })} />
              </label>)}
              <label>Same birthday<select value={rule.uniqueDates ? "oldest" : "all"} onChange={(event) => replaceRule(ruleId, { ...rule, uniqueDates: event.target.value === "oldest" })}>
                <option value="all">Count all</option><option value="oldest">Oldest per month and day</option>
              </select></label>
            </>}
            {rule.type === "ALPHABET" && <>
              <label>First letter of<select value={rule.field} onChange={(event) => replaceRule(ruleId, { ...rule, field: event.target.value === "county" ? "county" : "cache_name" })}>
                <option value="cache_name">Cache name</option><option value="county">County</option>
              </select></label>
              <label>Required letters<input required value={rule.letters.join("")} onChange={(event) => replaceRule(ruleId, {
                ...rule, letters: [...new Set(Array.from(event.target.value.normalize("NFC").toUpperCase()).filter((letter) => letter.trim()))]
              })} /></label>
            </>}
            {(rule.type === "COUNTRIES" || rule.type === "MONTHLY_ATTRIBUTE") && (
              <ExcludedGcInput
                key={`man-${ruleId}-${formGeneration}`}
                codes={rule.excludedGcCodes}
                onChange={(excludedGcCodes, invalid) => {
                  replaceRule(ruleId, { ...rule, excludedGcCodes });
                  setInvalidExclusions((current) => ({ ...current, [ruleId]: invalid }));
                }}
              />
            )}
            {rule.type === "MONTHLY_ATTRIBUTE"
              ? <label>Required months<input type="number" min={1} max={rule.months.length} required value={rule.overallMinimum} onChange={(event) => replaceRule(ruleId, { ...rule, overallMinimum: Number(event.target.value) })} /></label>
              : rule.type === "BIRTHDAY"
                ? <label>Required birthday caches<input type="number" min={1} max={1000000} required value={rule.minimumCaches} onChange={(event) => replaceRule(ruleId, { ...rule, minimumCaches: Number(event.target.value) })} /></label>
                : rule.type === "ALPHABET" || rule.type === "PROJECT_GC_SCRIPT" || !rule.type
                  ? null
                  : <label>{rule.type === "COUNTRIES" ? "Required countries" : "Required"}<input type="number" min={1} max={rule.type === "CALENDAR_DAYS" || rule.type === "CALENDAR_FILL" ? 366 : rule.type === "DIFFICULTY_TERRAIN" ? 81 : rule.type === "FIND_STREAK" ? 365 : rule.type === "DISTINCT_TYPES" ? 100 : 1000000} required value={rule.minimum} onChange={(event) => replaceRule(ruleId, { ...rule, minimum: Number(event.target.value) })} /></label>}
            {rules.length > 1 && <button className="challenge-icon-button" type="button" aria-label="Remove rule" onClick={() => removeRule(ruleId)}><X size={18} /></button>}
          </div>)}
        </div>}
        <div className="challenge-actions">{!showProjectGcImport && rules[0]?.rule.type !== "PROJECT_GC_SCRIPT" && <button className="ghost-button challenge-small-button" type="button" disabled={rules.length >= 10} onClick={() => setRules((current) => [...current, makeDraftRule()])}><Plus size={17} />Add AND rule</button>}{editingId && <button className="ghost-button challenge-small-button" type="button" onClick={resetForm}><X size={17} />Cancel editing</button>}<button className="primary-button" disabled={busy !== null || readingLuaFile || (showProjectGcImport && !projectGcImported) || allInvalidExclusions.length > 0}>{busy === "save" ? "Saving…" : projectGcImported ? "Save and run" : editingId ? "Update checker" : "Save checker"}</button></div>
      </form>
    </section>

    {error && <p className="error">{error}</p>}
    {!!checkers.length && <section className="panel challenge-checker-toolbar">
      <div className="challenge-checker-filters">
        <label className="challenge-checker-search"><span>Search caches</span><div><Search size={17} /><input type="search" value={checkerSearch} onChange={(event) => setCheckerSearch(event.target.value)} placeholder="GC code, name, or description…" /></div></label>
        <label><span>Progress after running</span><select value={stage} onChange={e=>setStage(e.target.value)}><option value="">All</option>{["Not run","Qualified","Almost there","In progress","Completed"].map(s=><option key={s}>{s}</option>)}</select></label>
        <label><span>Sort by</span><select value={checkerSort} onChange={(event) => setCheckerSort(event.target.value)}><option value="updated-desc">Recently edited</option><option value="name-asc">Name A–Z</option><option value="code-asc">GC code</option><option value="status">Result status</option></select></label>
      </div>
      <div className="challenge-actions challenge-batch-actions">
        <button className="ghost-button challenge-small-button" type="button" disabled={!visibleCheckers.length || busy === "batch"} onClick={() => setSelectedIds((current) => { const next = new Set(current); visibleCheckers.forEach((checker) => allVisibleSelected ? next.delete(checker.id) : next.add(checker.id)); return next; })}>{allVisibleSelected ? "Clear visible" : `Select visible (${visibleCheckers.length})`}</button>
        <button className="ghost-button challenge-small-button" type="button" disabled={!selectedCheckers.length || busy !== null} onClick={() => void runMany(selectedCheckers)}><Play size={17} />Run selected ({selectedCheckers.length})</button>
        <button className="primary-button challenge-small-button" type="button" disabled={!checkers.length || busy !== null} onClick={() => void runMany(checkers)}><Play size={17} />Run all ({checkers.length})</button>
        {batchProgress && <span className="muted challenge-batch-progress" role="status">Running {batchProgress.done} of {batchProgress.total}…</span>}
      </div>
      <small className="muted">Showing {visibleCheckers.length} of {checkers.length} checker{checkers.length === 1 ? "" : "s"}</small>
    </section>}
    {!!checkers.length && <SchedulerDownload />}
    <section className="challenge-list">
      {visibleCheckers.map((checker) => { const result = results[checker.id]; return <article className={`panel challenge-card ${selectedIds.has(checker.id) ? "selected" : ""}`} key={checker.id}>
        <div className="challenge-card-heading"><div className="challenge-card-title"><label className="challenge-card-selector"><input type="checkbox" checked={selectedIds.has(checker.id)} onChange={() => toggleSelected(checker.id)} aria-label={`Select ${checker.gcCode ?? checker.name}`} /></label><div><p className="eyebrow">{checker.gcCode || "Unlinked checker"}</p><h2>{checker.name}</h2>{checker.description && <p className="muted">{checker.description}</p>}</div></div><span className={`challenge-status ${result ? result.passed ? "pass" : "fail" : ""}`}>{result ? result.passed ? <><Check size={18} />{progressOf(result)}</> : <><X size={18} />{progressOf(result)}</> : "Not run"}</span></div>
        <div className="challenge-actions"><button className="primary-button" disabled={busy !== null} onClick={() => void run(checker)}><Play size={17} />{busy === checker.id ? "Running…" : "Run checker"}</button><button className="ghost-button challenge-small-button" disabled={busy !== null} onClick={() => edit(checker)}><Pencil size={17} />Edit</button><button className="ghost-button challenge-small-button" disabled={busy !== null} onClick={() => void publish(checker)}><Globe2 size={17} />{checker.publishedAt ? "Unpublish" : "Publish result"}</button>{checker.publishedAt && checker.gcCode && <button className="ghost-button challenge-small-button" disabled={busy !== null} onClick={() => void copy(shareUrl(checker), `url-${checker.id}`)}><Clipboard size={17} />{copied === `url-${checker.id}` ? "Copied" : "Copy public link"}</button>}<button className="challenge-icon-button danger" disabled={busy !== null} aria-label="Delete checker" onClick={() => void remove(checker)}><Trash2 size={17} /></button></div>
        {refreshControl(checker)}
        {checker.rules.length === 1 && checker.rules[0]?.type === "TOTAL_FINDS" && checker.rules[0].minimum === 1000 && (
          <small className="muted">This checker uses the former default of 1,000 total finds. Verify the requirement against the listing and edit it if needed.</small>
        )}
        {result && <div className="challenge-result"><div className="challenge-result-rules">{result.rules.map((rule, index) => <div key={index}><span>{rule.passed ? <Check size={17} /> : <X size={17} />}{rule.label}</span><strong>{rule.current.toLocaleString()} / {rule.required.toLocaleString()}</strong><small>{rule.detail}</small>{!rule.passed && rule.current < rule.required && <small>{Math.max(0,rule.required-rule.current)} remaining · <a href={checker.rules[index]?.type==="DIFFICULTY_TERRAIN"?"/travel?gapFilter=missing_dt":checker.rules[index]?.type==="PLACED_MONTHS"?"/travel?gapFilter=missing_jasmer":"/travel"}>Explore stops</a></small>}<EvidenceList evidence={rule.evidence} limited={rule.evidenceLimited} />{rule.calendar && <CalendarGrid calendar={rule.calendar} />}</div>)}</div><label>Proof for your log or cache owner<textarea readOnly value={result.proofText} /></label><button className="ghost-button challenge-small-button" onClick={() => void copy(result.proofText, `proof-${checker.id}`)}><Clipboard size={17} />{copied === `proof-${checker.id}` ? "Copied" : "Copy proof"}</button></div>}
      </article>; })}
      {!checkers.length && <div className="panel muted">No saved checkers yet. Create one above and run it against your imported finds.</div>}
      {!!checkers.length && !visibleCheckers.length && <div className="panel muted">No challenge caches match “{checkerSearch}”.</div>}
    </section>
  </AppShell>;
}

function EvidenceList({ evidence, limited }: { evidence: Evidence[]; limited: boolean }) {
  if (!evidence.length) return null;
  return <details className="challenge-evidence"><summary>View supporting finds ({evidence.length}{limited ? "+" : ""})</summary><div>{evidence.map((row, index) => <p key={`${row.gcCode}-${row.date}-${index}`}><time>{row.date}</time><a href={`https://coord.info/${row.gcCode}`} target="_blank" rel="noreferrer">{row.gcCode}</a><span>{row.name}</span></p>)}</div>{limited && <small>Showing the first 500 supporting finds.</small>}</details>;
}

function parseGcCodes(raw: string): { valid: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const token of raw.split(/[\s,;]+/)) {
    const clean = token.trim().toUpperCase();
    if (!clean) continue;
    if (/^GC[A-Z0-9]+$/.test(clean)) {
      if (!seen.has(clean)) {
        seen.add(clean);
        valid.push(clean);
      }
    } else {
      invalid.push(clean);
    }
  }
  return { valid, invalid };
}

function ExcludedGcInput({ codes, onChange }: { codes: string[]; onChange: (next: string[], invalid: string[]) => void }) {
  const [text, setText] = useState(() => codes.join(", "));
  const [invalidTokens, setInvalidTokens] = useState<string[]>([]);
  const joined = codes.join(", ");

  useEffect(() => {
    const parsed = parseGcCodes(text);
    if (parsed.invalid.length === 0 && parsed.valid.join(", ") !== joined) {
      setText(joined);
    }
  }, [joined]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <label>
      <span>Excluded GC codes <small>(optional manual list)</small></span>
      <input
        type="text"
        value={text}
        placeholder="GC12345, GC67890"
        aria-invalid={invalidTokens.length > 0 ? "true" : undefined}
        onChange={(event) => {
          const nextText = event.target.value.toUpperCase();
          setText(nextText);
          const parsed = parseGcCodes(nextText);
          setInvalidTokens(parsed.invalid);
          onChange(parsed.valid, parsed.invalid);
        }}
      />
      {invalidTokens.length > 0 ? (
        <small className="error" role="alert">
          Invalid GC code{invalidTokens.length === 1 ? "" : "s"}: {invalidTokens.join(", ")} (expected format like GC12345)
        </small>
      ) : null}
    </label>
  );
}

function LocationRuleFields({ rule, countries, regionCatalogs, countyCatalogs, loadCatalog, onChange }: { rule: Extract<Rule, { type: "LOCATION" }>; countries: LocationCountry[]; regionCatalogs: Record<string, string[]>; countyCatalogs: Record<string, string[]>; loadCatalog: (country: string, region?: string) => Promise<void>; onChange: (rule: Extract<Rule, { type: "LOCATION" }>) => void }) {
  const inferredCountry = rule.field === "region"
    ? countries.find((item) => item.regions.some((region) => region.name === rule.value))?.name
    : rule.field === "county"
      ? countries.find((item) => item.regions.some((region) => region.counties.includes(rule.value)))?.name
      : undefined;
  const selectedCountry = rule.country ?? (rule.field === "country" ? rule.value : inferredCountry ?? "");
  const inferredRegion = rule.field === "county"
    ? countries.find((item) => item.name === selectedCountry)?.regions.find((region) => region.counties.includes(rule.value))?.name
    : undefined;
  const selectedRegion = rule.region ?? (rule.field === "region" ? rule.value : inferredRegion ?? "");
  const selectedCounty = rule.field === "county" ? rule.value : "";
  const country = countries.find((item) => item.name === selectedCountry);
  const region = country?.regions.find((item) => item.name === selectedRegion);
  const regionNames = regionCatalogs[selectedCountry] ?? country?.regions.map((item) => item.name) ?? [];
  const countyNames = countyCatalogs[`${selectedCountry}\u0000${selectedRegion}`] ?? region?.counties ?? [];
  useEffect(() => { if (selectedCountry) void loadCatalog(selectedCountry); }, [selectedCountry]);
  useEffect(() => { if (selectedCountry && selectedRegion) void loadCatalog(selectedCountry, selectedRegion); }, [selectedCountry, selectedRegion]);
  return <>
    <SearchableLocationInput label="Country" required value={selectedCountry} options={countries.map((item) => item.name)} placeholder="Search countries…" onSelect={(value) => {
      onChange({ type: "LOCATION", field: "country", value, country: value || undefined, minimum: rule.minimum });
    }} />
    <SearchableLocationInput label="Region" optional emptyLabel="Whole country" value={selectedRegion} options={regionNames} placeholder="Whole country / search…" disabled={!selectedCountry || !regionNames.length} onSelect={(value) => {
      onChange(value
        ? { type: "LOCATION", field: "region", value, country: selectedCountry, region: value, minimum: rule.minimum }
        : { type: "LOCATION", field: "country", value: selectedCountry, country: selectedCountry, minimum: rule.minimum });
    }} />
    <SearchableLocationInput label="County" optional emptyLabel="Whole region" value={selectedCounty} options={countyNames} placeholder="Whole region / search…" disabled={!selectedRegion || !countyNames.length} onSelect={(value) => {
      onChange(value
        ? { type: "LOCATION", field: "county", value, country: selectedCountry, region: selectedRegion, minimum: rule.minimum }
        : { type: "LOCATION", field: "region", value: selectedRegion, country: selectedCountry, region: selectedRegion, minimum: rule.minimum });
    }} />
  </>;
}

function searchableLocation(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase()
    .replaceAll("ø", "o").replaceAll("æ", "ae").replaceAll("ð", "d").replaceAll("þ", "th");
}

function SearchableLocationInput({ label, optional, required, emptyLabel, value, options, placeholder, disabled, onSelect }: { label: string; optional?: boolean; required?: boolean; emptyLabel?: string; value: string; options: string[]; placeholder: string; disabled?: boolean; onSelect: (value: string) => void }) {
  const listId = useId();
  const [draft, setDraft] = useState(value);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => setDraft(value), [value]);
  const exactOption = (candidate: string) => options.find((option) => option.localeCompare(candidate.trim(), undefined, { sensitivity: "base" }) === 0);
  const query = draft === value ? "" : searchableLocation(draft.trim());
  const filtered = query ? options.filter((option) => searchableLocation(option).includes(query)) : options;
  const choices = [...(optional && emptyLabel && !query ? [{ value: "", label: emptyLabel }] : []), ...filtered.map((option) => ({ value: option, label: option }))];
  const choose = (next: string) => {
    setDraft(next);
    setOpen(false);
    onSelect(next);
  };
  const activeOptionId = `${listId}-option-${activeIndex}`;
  useEffect(() => {
    if (open) document.getElementById(activeOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, activeOptionId, open]);
  return <div className="challenge-location-field" onBlur={(event) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    const match = exactOption(draft);
    if (match) choose(match);
    else if (!draft && optional) choose("");
    else setDraft(value);
    setOpen(false);
  }}>
    <span>{label}{optional && <small>Optional</small>}</span>
    <div className="challenge-location-search"><Search aria-hidden="true" size={15} /><input
      type="text"
      autoComplete="off"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={open && choices.length ? activeOptionId : undefined}
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      required={required}
      disabled={disabled}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        setOpen(true);
        setActiveIndex(0);
        event.target.setCustomValidity("");
        if (!next) onSelect("");
      }}
      onFocus={(event) => {
        setOpen(true);
        setActiveIndex(Math.max(0, choices.findIndex((choice) => choice.value === value)));
        event.currentTarget.select();
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
          const direction = event.key === "ArrowDown" ? 1 : -1;
          setActiveIndex((current) => choices.length ? (current + direction + choices.length) % choices.length : 0);
        } else if (event.key === "Enter" && open && choices[activeIndex]) {
          event.preventDefault();
          choose(choices[activeIndex]!.value);
        } else if (event.key === "Escape") {
          event.preventDefault(); setDraft(value); setOpen(false);
        }
      }}
    />{open && <div className="challenge-location-menu" id={listId} role="listbox">
      {choices.map((choice, index) => <button
        type="button"
        id={`${listId}-option-${index}`}
        role="option"
        aria-selected={choice.value === value}
        className={index === activeIndex ? "active" : undefined}
        key={choice.value || "__empty"}
        tabIndex={-1}
        onMouseEnter={() => setActiveIndex(index)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => choose(choice.value)}
      ><span>{choice.label}</span>{choice.value === value && <Check aria-hidden="true" size={15} />}</button>)}
      {!choices.length && <p>No matching {label.toLocaleLowerCase()}s</p>}
    </div>}</div>
  </div>;
}
