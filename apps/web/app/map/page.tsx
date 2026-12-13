"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {usePreference} from "../../lib/preferences"
import {inside,distance,type Vertex} from "../../lib/outing"
import {projectCoordinate} from "@geostats/shared"
import Link from "next/link";
import { Download } from "lucide-react";
import { isValidMapPoint } from "../../lib/map-bounds";
import { FilterBar } from "../../components/filter-bar";
import { AppShell } from "../../components/app-shell";
import { CacheMap, CacheMapPoint, getCacheTypeColor, type MapBasemapStyle, type MapDisplayMode } from "../../components/cache-map";
import { CacheDrawer } from "../../components/ui/cache-drawer";
import { apiFetch } from "../../lib/api";
import { activeMapFilterCount, EMPTY_MAP_FILTERS, filterMapPoints, MapFilters, mapFilterValues } from "../../lib/map-filters";
import {
  applyMapLoadProgress,
  loadMapPoints,
  MAX_MAP_POINTS,
  type MapLoadProgress,
  type MapPath
} from "../../lib/map-loader";

function mapPointDate(point: CacheMapPoint) {
  return point.isOwnHide ? point.placedAt : point.foundAt;
}

function mapPointTime(point: CacheMapPoint) {
  const timestamp = Date.parse(mapPointDate(point) ?? "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export default function MapPage() {
  const [points, setPoints] = useState<CacheMapPoint[]>([]);
  // Keep the option source independent from the currently filtered result.
  // Otherwise selecting one value leaves only that value in the next response
  // and makes the other choices disappear from the controls.
  const [optionPoints, setOptionPoints] = useState<CacheMapPoint[]>([]);
  const [filters, setFilters] = useState<MapFilters>(EMPTY_MAP_FILTERS);
  const [loadedFilters, setLoadedFilters] = useState<MapFilters>(EMPTY_MAP_FILTERS);
  const [debouncedQuery, setDebouncedQuery] = useState(EMPTY_MAP_FILTERS.query);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [displayMode, setDisplayMode] = useState<MapDisplayMode>("clusters");
  const [basemap, setBasemap] = useState<MapBasemapStyle>("dark");
  const [selectedGcCode, setSelectedGcCode] = useState<string | null>(null);
  const [showSolvedMysteries, setShowSolvedMysteries] = useState(true);
  const [showUnfoundCaches, setShowUnfoundCaches] = useState(false);
  const [mysteryPoints, setMysteryPoints] = useState<CacheMapPoint[]>([]);
  const [unfound, setUnfound] = useState<{ points: CacheMapPoint[]; totalCount: number; truncated: boolean } | null>(null);
  const [unfoundError, setUnfoundError] = useState(false);
  const loadSequenceRef = useRef(0);

  useEffect(() => {
    if (!showSolvedMysteries) {
      setMysteryPoints([]);
      return;
    }
    let active = true;
    void apiFetch<{ points: CacheMapPoint[] }>("/map/mysteries")
      .then((res) => { if (active) setMysteryPoints(res.points); })
      .catch(() => { if (active) setMysteryPoints([]); });
    return () => { active = false; };
  }, [showSolvedMysteries]);

  useEffect(() => {
    if (!showUnfoundCaches) {
      setUnfound(null);
      setUnfoundError(false);
      return;
    }
    let active = true;
    void apiFetch<NonNullable<typeof unfound>>("/map/unfound")
      .then((res) => { if (active) setUnfound(res); })
      .catch(() => { if (active) setUnfoundError(true); });
    return () => { active = false; };
  }, [showUnfoundCaches]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQuery(filters.query), 300);
    return () => window.clearTimeout(timeout);
  }, [filters.query]);

  const requestFilters = useMemo(
    () => ({
      query: debouncedQuery,
      source: filters.source,
      cacheType: filters.cacheType,
      size: filters.size,
      country: filters.country,
      region: filters.region,
      difficultyMin: filters.difficultyMin,
      difficultyMax: filters.difficultyMax,
      terrainMin: filters.terrainMin,
      terrainMax: filters.terrainMax,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo
    }),
    [
      debouncedQuery,
      filters.cacheType,
      filters.country,
      filters.dateFrom,
      filters.dateTo,
      filters.difficultyMax,
      filters.difficultyMin,
      filters.region,
      filters.size,
      filters.source,
      filters.terrainMax,
      filters.terrainMin
    ]
  );

  useEffect(() => {
    let active = true;
    const sequence = ++loadSequenceRef.current;
    const abortController = new AbortController();
    setLoading(true);
    setError(null);

    const paths: MapPath[] =
      requestFilters.source === "finds" ? ["/map/caches"] : requestFilters.source === "hides" ? ["/map/hides"] : ["/map/caches", "/map/hides"];
    const findIndex = paths.indexOf("/map/caches");
    const hideIndex = paths.indexOf("/map/hides");
    const progressByPath = new Map<MapPath, Omit<MapLoadProgress, "path" | "reset" | "terminal">>();
    let published = false;

    const publishProgress = (progress: MapLoadProgress) => {
      if (!active || sequence !== loadSequenceRef.current) {
        return;
      }
      const next = applyMapLoadProgress(paths, progressByPath, progress);
      if (!progress.reset && !published) {
        published = true;
        setLoadedFilters(requestFilters);
      }
      setPoints(next.points);
      // Text search and source selection may narrow the loaded response, but
      // metadata filters must not rewrite their own option lists. Refresh the
      // option source only while loading an otherwise unfiltered history.
      const hasMetadataFilters = Boolean(
        requestFilters.cacheType ||
          requestFilters.size ||
          requestFilters.country ||
          requestFilters.region ||
          requestFilters.difficultyMin ||
          requestFilters.difficultyMax ||
          requestFilters.terrainMin ||
          requestFilters.terrainMax ||
          requestFilters.dateFrom ||
          requestFilters.dateTo
      );
      if (!hasMetadataFilters) {
        setOptionPoints(next.points);
      }
      setHistoryTruncated(next.truncated);
      setTotalCount(next.totalCount);
    };

    void Promise.allSettled(paths.map((path) => loadMapPoints(path, abortController.signal, requestFilters, apiFetch, 0, publishProgress))).then((results) => {
      if (!active || sequence !== loadSequenceRef.current) {
        return;
      }
      const findResult = findIndex >= 0 ? results[findIndex] : undefined;
      const hideResult = hideIndex >= 0 ? results[hideIndex] : undefined;
      const findsFailed = findResult?.status === "rejected";
      const hidesFailed = hideResult?.status === "rejected";
      setError(
        findsFailed && hidesFailed
          ? "Could not load map points."
          : findsFailed
            ? hideResult
              ? "Finds could not be loaded. Own hides are still shown."
              : "Finds could not be loaded."
            : hidesFailed
              ? findResult
                ? "Own hides could not be loaded. Finds are still shown."
                : "Own hides could not be loaded."
              : null
      );
      setLoading(false);
    });
    return () => {
      active = false;
      abortController.abort();
    };
  }, [requestFilters]);

  const filterOptionPoints = useMemo(() => [
    ...(optionPoints.length > 0 ? optionPoints : points),
    ...mysteryPoints,
    ...(unfound?.points ?? [])
  ], [optionPoints, points, mysteryPoints, unfound]);
  const cacheTypes = useMemo(() => mapFilterValues(filterOptionPoints, "cacheType"), [filterOptionPoints]);
  const sizes = useMemo(() => mapFilterValues(filterOptionPoints, "size"), [filterOptionPoints]);
  const countries = useMemo(() => mapFilterValues(filterOptionPoints, "country"), [filterOptionPoints]);
  const regions = useMemo(
    () => mapFilterValues(filters.country ? filterOptionPoints.filter((point) => point.country === filters.country) : filterOptionPoints, "region"),
    [filterOptionPoints, filters.country]
  );
  const matchingPoints = useMemo(() => filterMapPoints(points, loadedFilters), [loadedFilters, points]);
  const filteredPoints = useMemo(() => matchingPoints.filter(isValidMapPoint), [matchingPoints]);
  const filteredMysteryPoints = useMemo(
    () => showSolvedMysteries ? filterMapPoints(mysteryPoints, loadedFilters) : [],
    [loadedFilters, mysteryPoints, showSolvedMysteries]
  );
  const filteredUnfoundPoints = useMemo(
    () => showUnfoundCaches && unfound ? filterMapPoints(unfound.points, loadedFilters) : [],
    [loadedFilters, showUnfoundCaches, unfound]
  );
  const [drawing,draw]=useState(""),[polygon,shape]=useState<Vertex[]>([]),[radius,resize]=useState(5)
  const [viewName,nameView]=useState("")
  const view={filters,displayMode,basemap,showSolvedMysteries,showUnfoundCaches,polygon,radius}
  const [saved,save,ready]=usePreference<Array<typeof view & {name:string}>>("map-views",[])
  const [undo,setUndo]=useState<typeof saved>()
  const overlay=useMemo(()=>{
    const center=polygon[0]
    if(!center)return undefined
    if(polygon.length===1&&drawing!=="area")return Array.from({length:73},(_,i)=>{const p=projectCoordinate(center[1],center[0],radius*1000,i*5);return [p.longitude,p.latitude]})
    return [...polygon,center]
  },[polygon,radius,drawing])
  const allPoints = useMemo(
    () => [...filteredPoints, ...filteredMysteryPoints, ...filteredUnfoundPoints],
    [filteredMysteryPoints, filteredPoints, filteredUnfoundPoints]
  );
  const combinedPoints=useMemo(()=>{
    if(drawing||!polygon.length)return allPoints
    const [longitude,latitude]=polygon[0]!
    return allPoints.filter(p=>polygon.length===1?distance(p,{latitude,longitude})<=radius:inside(p,polygon))
  },[allPoints,drawing,polygon,radius])
  const findCount = useMemo(() => combinedPoints.filter((point) => !point.isOwnHide&&!point.isUnfound&&!point.isSolvedMystery).length, [combinedPoints]);
  const ownHideCount = combinedPoints.filter(p=>p.isOwnHide).length;
  const missingCoordinates = matchingPoints.length - filteredPoints.length;
  const visiblePoints = useMemo(() => [...combinedPoints].sort((a, b) => mapPointTime(b) - mapPointTime(a)).slice(0, 20), [combinedPoints]);
  const activeFilterCount = activeMapFilterCount(filters);
  const mapLoading = loading || filters.query !== debouncedQuery;
  const ratings = Array.from({ length: 9 }, (_, index) => String(1 + index * 0.5));

  function exportMapGpx() {
    if (!combinedPoints.length) return;
    const esc = (value: string) => value.replace(/[<>&'"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[ch] ?? ch));
    const waypoints = combinedPoints
      .map((point) => `  <wpt lat="${point.latitude}" lon="${point.longitude}"><name>${esc(point.gcCode)}</name><desc>${esc(point.name)}</desc></wpt>`)
      .join("\n");
    const blob = new Blob(
      [`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Geostats" xmlns="http://www.topografix.com/GPX/1/1">\n${waypoints}\n</gpx>`],
      { type: "application/gpx+xml" }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "geostats-map-points.gpx";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportMapCsv() {
    if (!combinedPoints.length) return;
    const esc = (value: unknown) => {
      const text = String(value ?? "");
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const rows = [
      ["GC Code", "Name", "Type", "Difficulty", "Terrain", "Latitude", "Longitude", "Country", "Region", "County"].join(","),
      ...combinedPoints.map((point) =>
        [point.gcCode, point.name, point.cacheType ?? "", point.difficulty ?? "", point.terrain ?? "", point.latitude, point.longitude, point.country ?? "", point.region ?? "", point.county ?? ""]
          .map(esc)
          .join(",")
      )
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "geostats-map-points.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function setFilter<K extends keyof MapFilters>(key: K, value: MapFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  return (
    <AppShell>
      <header className="page-header">
        <div>
          <p className="eyebrow">Explore your cache history</p>
          <h1>Map</h1>
        </div>
      </header>
      <details className="panel outing"><summary>Saved searches & areas · {saved.length} saved</summary>
      <div className="outing-row">
      <button className="secondary-button" onClick={()=>{draw("area");shape([])}}>Draw area</button>
      <button className="secondary-button" disabled={drawing!=="area"||polygon.length<3} onClick={()=>draw("")}>Apply {polygon.length} corners</button>
      <label>Radius (km)<input type="number" value={radius} min={.1} max={1000} step={.1} onChange={e=>resize(Math.min(1000,Math.max(.1,Number(e.target.value))))}/></label>
      <button className="secondary-button" onClick={()=>{draw("circle");shape([])}}>Pick centre</button>
      <button className="text-button" onClick={()=>{draw("");shape([])}}>Clear area</button>
      {drawing?<strong>Click the map to set {drawing==="area"?"each corner":"the centre"}.</strong>:<strong>{combinedPoints.length} visible</strong>}
      </div>
      <div className="outing-row"><label>Search name<input value={viewName} maxLength={60} onChange={e=>nameView(e.target.value)}/></label>
      <button className="secondary-button" disabled={!ready||!!drawing||!viewName.trim()} onClick={()=>{setUndo(saved);save([...saved.filter(s=>s.name!==viewName.trim()),{...view,name:viewName.trim()}]);nameView("")}}>Save view on device</button>
      {undo&&<button className="text-button" onClick={()=>{save(undo);setUndo(undefined)}}>Undo</button>}</div>
      {saved.map(v=><div className="outing-row" key={v.name}><button className="text-button" onClick={()=>{setFilters(v.filters);setDisplayMode(v.displayMode);setBasemap(v.basemap);setShowSolvedMysteries(v.showSolvedMysteries);setShowUnfoundCaches(v.showUnfoundCaches);draw("");shape(v.polygon);resize(v.radius)}}>{v.name}</button>
      <button className="text-button" onClick={()=>{setUndo(saved);save(saved.filter(s=>s!==v))}}>Remove</button></div>)}</details>
      <FilterBar
        label="Search map"
        placeholder="Search by name or GC code"
        query={filters.query}
        onQuery={value => setFilter("query", value)}
        active={activeFilterCount > 0||!!polygon.length}
        onClear={() => {setFilters(EMPTY_MAP_FILTERS);shape([]);draw("")}}
      >
        <label>
          <span>Show</span>
          <select onChange={(event) => setFilter("source", event.target.value as MapFilters["source"])} value={filters.source}>
            <option value="all">Finds and own hides</option>
            <option value="finds">Finds only</option>
            <option value="hides">Own hides only</option>
          </select>
        </label>
        <label>
          <span>Cache type</span>
          <select onChange={(event) => setFilter("cacheType", event.target.value)} value={filters.cacheType}>
            <option value="">All types</option>
            {cacheTypes.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Size</span>
          <select onChange={(event) => setFilter("size", event.target.value)} value={filters.size}>
            <option value="">All sizes</option>
            {sizes.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Country</span>
          <select
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                country: event.target.value,
                region: ""
              }))
            }
            value={filters.country}
          >
            <option value="">All countries</option>
            {countries.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Region</span>
          <select onChange={(event) => setFilter("region", event.target.value)} value={filters.region}>
            <option value="">All regions</option>
            {regions.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <fieldset className="map-range-filter">
          <legend>Difficulty</legend>
          <select aria-label="Minimum difficulty" onChange={(event) => setFilter("difficultyMin", event.target.value)} value={filters.difficultyMin}>
            <option value="">Min</option>
            {ratings.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <span>to</span>
          <select aria-label="Maximum difficulty" onChange={(event) => setFilter("difficultyMax", event.target.value)} value={filters.difficultyMax}>
            <option value="">Max</option>
            {ratings.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </fieldset>
        <fieldset className="map-range-filter">
          <legend>Terrain</legend>
          <select aria-label="Minimum terrain" onChange={(event) => setFilter("terrainMin", event.target.value)} value={filters.terrainMin}>
            <option value="">Min</option>
            {ratings.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <span>to</span>
          <select aria-label="Maximum terrain" onChange={(event) => setFilter("terrainMax", event.target.value)} value={filters.terrainMax}>
            <option value="">Max</option>
            {ratings.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </fieldset>
        <label>
          <span>Found or placed after</span>
          <input onChange={(event) => setFilter("dateFrom", event.target.value)} type="date" value={filters.dateFrom} />
        </label>
        <label>
          <span>Found or placed before</span>
          <input onChange={(event) => setFilter("dateTo", event.target.value)} type="date" value={filters.dateTo} />
        </label>
      </FilterBar>
      {missingCoordinates > 0 && (
        <p className="notice">
          The map and exports skip {missingCoordinates} {missingCoordinates === 1 ? "record" : "records"} without coordinates.{" "}
          <Link href="/upload">Import cache data</Link>
        </p>
      )}
      {error ? <p className="notice error">{error}</p> : null}
      {historyTruncated ? <p className="notice">Unfiltered map history is capped at {MAX_MAP_POINTS.toLocaleString()} points to keep the browser responsive. Use a filter to search the complete matching history.</p> : null}
      {showUnfoundCaches && unfoundError ? <p className="notice error">Could not load unfound caches. Turn the overlay off and on to retry.</p> : null}
      {showUnfoundCaches && unfound?.truncated ? (
        <p className="notice">The unfound overlay loaded {unfound.points.length.toLocaleString()} of {unfound.totalCount.toLocaleString()} caches. Map filters and exports for this overlay use those loaded caches.</p>
      ) : null}
      {showUnfoundCaches && unfound?.totalCount === 0 ? (
        <p className="notice">
          No unfound caches in your account pool yet. <Link href="/upload?purpose=travel#travel-cache-import">Upload a Pocket Query or GSAK cache list →</Link>
        </p>
      ) : null}
      <section className="map-stage">
        <div className="map-toolbar">
          <div className="map-toolbar-summary">
            <strong aria-live="polite">{mapLoading ? "Loading map points..." : `${combinedPoints.length.toLocaleString()} ${combinedPoints.length === 1 ? "point" : "points"} shown`}</strong>
            <small className="muted">
              {[
                `${findCount} ${findCount === 1 ? "find" : "finds"}`,
                `${ownHideCount} own ${ownHideCount === 1 ? "hide" : "hides"}`,
                showSolvedMysteries && filteredMysteryPoints.length ? `${filteredMysteryPoints.length} solved ${filteredMysteryPoints.length === 1 ? "mystery" : "mysteries"}` : null,
                showUnfoundCaches && filteredUnfoundPoints.length ? `${filteredUnfoundPoints.length} unfound` : null
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
          <div className="map-toolbar-controls">
            <div className="map-mode-switcher" role="group" aria-label="Map display mode">
              {(["points", "clusters", "heatmap"] as MapDisplayMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={displayMode === mode ? "active" : ""}
                  aria-pressed={displayMode === mode}
                  onClick={() => setDisplayMode(mode)}
                >
                  {mode === "points" ? "Points" : mode === "clusters" ? "Clusters" : "Heatmap"}
                </button>
              ))}
            </div>
            <div className="map-mode-switcher" role="group" aria-label="Basemap style">
              <button type="button" className={basemap === "dark" ? "active" : ""} aria-pressed={basemap === "dark"} onClick={() => setBasemap("dark")}>Dark</button>
              <button type="button" className={basemap === "light" ? "active" : ""} aria-pressed={basemap === "light"} onClick={() => setBasemap("light")}>OSM</button>
            </div>
            <label className="map-overlay-toggle">
              <input type="checkbox" checked={showSolvedMysteries} onChange={(event) => setShowSolvedMysteries(event.target.checked)} />
              <span>Solved mysteries ({mysteryPoints.length})</span>
            </label>
            <label className="map-overlay-toggle">
              <input type="checkbox" checked={showUnfoundCaches} onChange={(event) => setShowUnfoundCaches(event.target.checked)} />
              <span>Unfound{unfound ? ` (${unfound.totalCount.toLocaleString()})` : ""}</span>
            </label>
            <div className="map-exports">
              <button type="button" className="secondary-button" disabled={!combinedPoints.length} onClick={exportMapGpx}>
                <Download size={14} /> GPX
              </button>
              <button type="button" className="secondary-button" disabled={!combinedPoints.length} onClick={exportMapCsv}>
                <Download size={14} /> CSV
              </button>
            </div>
          </div>
        </div>
        <CacheMap overlay={overlay} pick={drawing?p=>{if(drawing==="circle"){shape([p]);draw("")}else shape([...polygon,p])}:undefined} points={combinedPoints} displayMode={displayMode} basemap={basemap} onSelectCache={setSelectedGcCode} />
      </section>
      <CacheDrawer gcCode={selectedGcCode} onClose={() => setSelectedGcCode(null)} />
      <section className="panel">
        <h2>Recent map points</h2>
        <div className="table-list">
          {visiblePoints.map((point) => (
            <div key={`${point.isOwnHide ? "hide" : "find"}-${point.gcCode}-${mapPointDate(point) || point.id}`} className="table-row">
              <a
                className="cache-link"
                href={`https://coord.info/${point.gcCode}`}
                rel="noreferrer"
                target="_blank"
                style={{
                  color: getCacheTypeColor(point.cacheType, point.isOwnHide)
                }}
              >
                <strong>{point.gcCode}</strong> {point.name}
              </a>
              <small
                style={{
                  color: getCacheTypeColor(point.cacheType, point.isOwnHide)
                }}
              >
                {point.isOwnHide ? "Own hide - " : ""}
                {point.latitude}, {point.longitude}
              </small>
            </div>
          ))}
          {!mapLoading && visiblePoints.length === 0 ? <p className="muted">No map points match these filters.</p> : null}
        </div>
      </section>
    </AppShell>
  );
}
