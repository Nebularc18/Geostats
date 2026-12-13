import { useState } from "react";
import { awards } from "../lib/progress";
import { estimate, suggest } from "../lib/outing";
import type { TravelSearchResult } from "../app/travel/page";
export function TripBudget({
  trip,
  selected,
  locks,
  apply,
}: {
  trip: TravelSearchResult;
  selected: Set<string>;
  locks: string[];
  apply: (ids: string[]) => void;
}) {
  const [budget, set] = useState({ km: 150, minutes: 300, walk: 5, search: 10, type: "" });
  const choices = trip.recommendations;
  const stops = choices.filter((s) => selected.has(s.id));
  const { km, minutes, gaps } = estimate(trip, stops, budget);
  const predicted = trip.progress
    ? awards(trip.progress, {
        ...trip.progress,
        total: trip.progress.total + stops.filter((s) => !s.found).length,
        dt: trip.progress.dt + [...gaps].filter((g) => g.startsWith("Missing D/T")).length,
        months: trip.progress.months + [...gaps].filter((g) => g.startsWith("Missing Jasmer")).length,
      })
    : [];
  const backups = choices
    .filter((s) => !s.found && !selected.has(s.id) && (!budget.type || budget.type === s.cacheType))
    .sort((a, b) => (b.fillsGaps?.length ?? 0) - (a.fillsGaps?.length ?? 0) || a.distanceKm - b.distanceKm);
  return (
    <section className="panel outing">
      <h3>Plan within a budget</h3>
      <div className="outing-row">
        {(
          [
            ["km", "Driving km"],
            ["minutes", "Total minutes"],
            ["walk", "Walk / stop (min)"],
            ["search", "Search / stop (min)"],
          ] as const
        ).map(([key, title]) => (
          <label key={key}>
            {title}
            <input
              type="number"
              min="0"
              value={budget[key]}
              onChange={(e) => set({ ...budget, [key]: Math.max(0, Number(e.target.value)) })}
            />
          </label>
        ))}

        <button className="secondary-button" onClick={() => apply(suggest(trip, choices, budget, choices.filter(s => locks.includes(s.gcCode))).map((s) => s.id))}>
          Suggest stops
        </button>
      </div>
      <strong aria-live="polite">
        {stops.length} stops · ≈ {Math.round(km)} km · {Math.floor(minutes / 60)} h {minutes % 60} min ·{" "}
        {stops.filter((s) => s.source === "mystery").length} solved mysteries · {gaps.size} distinct gaps{" "}
        {km > budget.km || minutes > budget.minutes ? "· Over budget" : ""}
      </strong>
      <small>
        Suggestions favour new gaps among these results. Estimates use{" "}
        {trip.route ? "the base route with return detours" : "a round trip from the start"}, adding 30% to straight-line
        legs at 45 km/h. Check roads and access before leaving.
      </small>
      {predicted.length > 0 && <strong>Potential badge levels · {predicted.join(", ")}</strong>}
      {gaps.size > 0 && (
        <details>
          <summary>Potential progress if found</summary>
          {[...gaps].join(" · ")}
        </details>
      )}
      {backups.length > 0 && (
        <details>
          <summary>Backup stops</summary>
          {backups.slice(0, 5).map((s) => (
            <p key={s.id}>
              {s.name} · {s.distanceKm} km · {s.fillsGaps?.join(", ")}{" "}
              <button className="text-button" onClick={() => apply([...selected, s.id])}>
                Add
              </button>
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
