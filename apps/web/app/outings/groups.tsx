import { useState, useEffect } from "react";
import { CacheMap, type CacheMapPoint } from "../../components/cache-map";
import { isValidMapPoint } from "../../lib/map-bounds";
import { apiFetch } from "../../lib/api";
import type { TravelPlan } from "@geostats/shared";
type Member = { name: string; me: boolean; votes: string[]; completed: string[]; message: string; updatedAt: string };
type Club = { id: string; title: string; codes: string[]; invite?: string; members: Member[] };
export function Groups({
  plans,
  found,
  locations,
}: {
  locations: CacheMapPoint[];
  plans: TravelPlan[];
  found: Set<string>;
}) {
  const byCode = new Map(locations.filter(isValidMapPoint).map((p) => [p.gcCode, p]));
  const [active, open] = useState("");
  const [clubs, set] = useState<Club[]>([]),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [codes, edit] = useState("");
  async function refresh(path = "", method = "GET", body?: unknown) {
    lock(true);
    fail("");
    try {
      if (path) await apiFetch("/field/" + path, { method, body: JSON.stringify(body) });
      set(await apiFetch<Club[]>("/field/clubs"));
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to load groups");
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  const activity = clubs
    .flatMap((club) =>
      club.members
        .filter((member) => !member.me && (member.message || member.completed.length || member.votes.length))
        .map((member) => ({ ...member, club: club.title, id: club.id })),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <section className="panel outing">
      <h2>Group trips & challenges</h2>
      <p>
        Anyone with the invitation code can join. Members see usernames, votes, posted updates and the stops you
        explicitly mark found. One point per reported find. Only GC codes are shared from a plan.
      </p>
      {!!activity.length && (
        <details open>
          <summary>Latest member updates</summary>
          {activity.slice(0, 20).map((m) => (
            <p key={m.id + m.name}>
              {new Date(m.updatedAt).toLocaleDateString()} · {m.club} · {m.name} · {m.completed.length} finds ·{" "}
              {m.votes.length} votes {m.message && " · " + m.message}
            </p>
          ))}
        </details>
      )}
      <form
        className="outing-row"
        onSubmit={(e) => {
          e.preventDefault();
          void refresh("clubs", "POST", {
            title: new FormData(e.currentTarget).get("title"),
            codes: codes.trim().split(/[\s,]+/),
          });
        }}
      >
        <label>
          Name
          <input name="title" maxLength={100} required />
        </label>
        <label>
          From a saved plan
          <select
            onChange={(e) =>
              edit(
                plans
                  .find((p) => p.id === e.target.value)
                  ?.caches.map((c) => c.gcCode)
                  .join(" ") ?? "",
              )
            }
          >
            <option value="">Choose…</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          GC codes
          <input required value={codes} onChange={(e) => edit(e.target.value)} />
        </label>
        <button disabled={busy} className="primary-button">
          Create group
        </button>
      </form>
      <form
        className="outing-row"
        onSubmit={(e) => {
          e.preventDefault();
          void refresh("join", "POST", { invite: new FormData(e.currentTarget).get("invite") });
        }}
      >
        <label>
          Invitation code
          <input required name="invite" />
        </label>
        <button className="secondary-button" disabled={busy}>
          Join
        </button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void refresh()}>
          Refresh
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {clubs.map((c) => {
        const me = c.members.find((m) => m.me)!;
        const stops = c.codes.flatMap((code) => byCode.get(code) ?? []);
        return (
          <article key={c.id}>
            <h3>{c.title}</h3>
            {c.invite && (
              <p>
                Invitation code · <code>{c.invite}</code>
              </p>
            )}
            <p>
              {[...c.members]
                .sort((a, b) => b.completed.length - a.completed.length)
                .map((m) => m.name + " · " + m.completed.length + " pts")
                .join(" / ")}
            </p>
            <button className="text-button" onClick={() => open(active === c.id ? "" : c.id)}>
              Route preview · {stops.length} of {c.codes.length} in your data
            </button>
            {active === c.id && (
              <>
                <p>
                  Lines follow group order using your own coordinates.{" "}
                  <a href="/upload?purpose=travel#travel-cache-import">Import missing listings</a>
                </p>
                {!!stops.length && <CacheMap points={stops} connect />}
              </>
            )}
            <form
              key={me.updatedAt}
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                void refresh("clubs/" + c.id, "PUT", {
                  votes: data.getAll("votes"),
                  completed: data.getAll("completed"),
                  message: data.get("message"),
                });
              }}
            >
              {c.codes.map((code) => (
                <div className="outing-row" key={code}>
                  <a href={"https://www.geocaching.com/geocache/" + code} target="_blank" rel="noreferrer">
                    {code}
                  </a>
                  {c.members.filter((m) => m.votes.includes(code)).length} votes ·{" "}
                  {c.members.some((m) => m.completed.includes(code)) ? "Found by a member" : "No reported finds"}{" "}
                  {found.has(code) && " · In your logbook"}
                  <label>
                    Vote
                    <input type="checkbox" name="votes" value={code} defaultChecked={me.votes.includes(code)} />
                  </label>
                  <label>
                    Share find
                    <input type="checkbox" name="completed" value={code} defaultChecked={me.completed.includes(code)} />
                  </label>
                </div>
              ))}
              <div className="outing-row">
                <label>
                  Latest update
                  <input name="message" maxLength={500} defaultValue={me.message} />
                </label>
                <button disabled={busy} className="secondary-button">
                  Post to group
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="text-button"
                  onClick={() => {
                    if (confirm(c.invite ? "Permanently delete this group for everyone?" : "Leave this group?"))
                      void refresh("clubs/" + c.id, "DELETE");
                  }}
                >
                  {c.invite ? "Delete group" : "Leave"}
                </button>
              </div>
            </form>
            {c.members.map(
              (m) =>
                m.message && (
                  <p key={m.name}>
                    {m.name} · {new Date(m.updatedAt).toLocaleDateString()} · {m.message}
                  </p>
                ),
            )}
          </article>
        );
      })}
    </section>
  );
}
