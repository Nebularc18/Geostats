import { useEffect, useState, type ReactNode } from "react";
import { officialCacheMilestones } from "@geostats/shared";
import Link from "next/link";
import { localDay } from "../lib/history";
import { usePreference } from "../lib/preferences";
import { apiFetch } from "../lib/api";
type Goal = { title: string; remaining: number; archived: boolean; completed: boolean; gapFilter: string | null };
export function NextSteps({
  total,
  calendar,
  maintenance,
}: {
  total: number;
  calendar?: { key: string; count: number }[];
  maintenance?: number;
}) {
  const [goals, set] = useState<Goal[]>([]);
  useEffect(() => {
    void apiFetch<{ goals: Goal[] }>("/goals")
      .then((r) =>
        set(
          r.goals
            .filter((g) => !g.completed && !g.archived)
            .sort((a, b) => a.remaining - b.remaining)
            .slice(0, 3),
        ),
      )
      .catch(() => {});
  }, []);
  const next = [...officialCacheMilestones()].find(n => n > total);
  return (
    <section className="panel outing">
      <h2>What to do next</h2>
      {calendar && !calendar.some((d) => d.key === localDay().slice(5) && d.count > 0) && (
        <Link href="/travel">A find today fills a calendar gap</Link>
      )}
      {!!maintenance && <Link href="/hides">{maintenance} hides need attention</Link>}
      {next && <Link href="/milestones">
        {next - total} more finds to reach {next}
      </Link>}
      {goals.map((g, i) => (
        <Link key={i} href={g.gapFilter ? "/travel?gapFilter=" + g.gapFilter : "/goals"}>
          {g.title} · {g.remaining} left →
        </Link>
      ))}
      <div className="outing-row">
        <Link href="/outings">Check calendar gaps</Link>
        <Link href="/outings?tab=Journal">Revisit DNFs</Link>
        <Link href="/outings?tab=Trips">Review last outing</Link>
      </div>
    </section>
  );
}
export function DashboardWidgets({ children, grid }: { children: ReactNode[]; grid: string }) {
  const names = ["Activity", "Breakdown", "Recent finds", "Records", "What to do next"];
  const [widgets, save] = usePreference(
    "widgets",
    names.map((name, i) => ({ name, i, show: true })),
  );
  return (
    <>
      <details className="panel">
        <summary>Customise dashboard</summary>
        {widgets.map((w, index) => (
          <div className="outing-row" key={w.name}>
            <label>
              <input
                type="checkbox"
                checked={w.show}
                onChange={() => save(widgets.map((item) => (w === item ? { ...w, show: !w.show } : item)))}
              />
              {w.name}
            </label>
            <button
              className="text-button"
              disabled={!index}
              onClick={() => {
                const copy = [...widgets];
                copy.splice(index, 1);
                copy.splice(index - 1, 0, w);
                save(copy);
              }}
            >
              Move up
            </button>
          </div>
        ))}
      </details>
      <div className={grid}>{widgets.map((w) => (w.show ? children[w.i] : null))}</div>
    </>
  );
}
