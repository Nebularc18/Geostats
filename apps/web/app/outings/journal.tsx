import { useState } from "react";
import Link from "next/link";
import { usePreference } from "../../lib/preferences";
import { apiFetch, currentAccount } from "../../lib/api";
import { day, redeemed } from "../../lib/history";
import { CacheMap, type CacheMapPoint as Point } from "../../components/cache-map";
export type Entry = { hasPhoto?: boolean; id: string; day: string; title: string; kind: string; note: string };
async function resize(file: File) {
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
  canvas.width = image.width * scale;
  canvas.height = image.height * scale;
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.7);
}
export function Journal({
  entries,
  reload,
  points,
  unfound,
  initial,
  date,
  code,
}: {
  entries: Entry[];
  reload: () => void;
  points: Point[];
  unfound: Point[];
  initial: string;
  date: string;
  code: string;
}) {
  const [kind, setKind] = useState(initial),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [photos, setPhotos] = useState<Record<string, string>>({});
  const [packed, pack] = usePreference<string[]>("supplies", []);
  const needsCode = ["DNF", "Maintenance", "Supplies"].includes(kind);
  const attempts = new Map<string, number>();
  const rows = entries.filter((e) => e.kind === kind);
  for (const row of rows) attempts.set(row.title, (attempts.get(row.title) ?? 0) + 1);
  const open = new Set(rows.filter((e) => !redeemed(points, e.title, e.day)).map((e) => e.title));
  const map = unfound.filter((p) => open.has(p.gcCode));
  const waits = rows.flatMap((e) => {
    const p = redeemed(points, e.title, e.day);
    return p ? [(Date.parse(day(p)) - Date.parse(e.day)) / 86400000] : [];
  });
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update journal");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel outing">
      <h2>Private journal</h2>
      <form
        className="outing"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const account = currentAccount();
          void run(async () => {
            const file = data.get("photo") as File;
            const title = String(data.get("title")).trim();
            const photo = file.size ? await resize(file) : null;
            if (!account || currentAccount() !== account || !form.isConnected)
              throw new Error("Account changed. Reopen the journal before saving.");
            await apiFetch("/field", {
              headers: { "X-Geostats-Account-Id": account },
              method: "POST",
              body: JSON.stringify({
                kind,
                title: needsCode ? title.toUpperCase() : title,
                note: data.get("note"),
                day: data.get("day"),
                photo,
              }),
            });
            if (currentAccount() !== account) return;
            form.reset();
            reload();
          });
        }}
      >
        <div className="outing-row">
          <label>
            Category
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {["DNF", "Trip", "Outing", "Maintenance", "Supplies", "Reminder"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input required type="date" name="day" defaultValue={date} />
          </label>
          <label>
            {needsCode ? "GC code" : "Title"}
            <input name="title" key={kind} defaultValue={kind === initial ? code : ""} maxLength={150} required />
          </label>
        </div>
        <textarea
          name="note"
          maxLength={4000}
          placeholder={kind === "Supplies" ? "One item per line. Checkmarks stay on this device." : "Notes or clues"}
          aria-label="Private notes"
        />
        <div className="outing-row">
          <label>
            Optional photo
            <input type="file" name="photo" accept="image/*" />
          </label>
          <button className="primary-button" disabled={busy}>
            Save entry
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {kind === "DNF" && (
        <>
          <h3>Revenge list</h3>
          <p>
            {rows.length} attempts · {open.size} caches outstanding · {waits.length} attempts redeemed · longest wait{" "}
            {Math.max(0, ...waits)} days
          </p>
          {!!map.length && <CacheMap points={map} />}
          <small>
            Map includes outstanding caches with imported coordinates. Redemption uses a find on or after the attempt
            date.
          </small>
        </>
      )}
      {rows.map((e) => {
        const found = kind === "DNF" && redeemed(points, e.title, e.day);
        return (
          <article key={e.id}>
            <strong>
              {e.day} · {needsCode ? <Link href={"/cache/" + e.title}>{e.title}</Link> : e.title}
            </strong>{" "}
            {found && "✓ Redeemed " + day(found)}
            {kind === "DNF" && (
              <p>
                {attempts.get(e.title)} attempts{" "}
                {unfound.some((p) => p.gcCode === e.title && p.lastListingFind && p.lastListingFind > e.day) &&
                  " · Newer find in imported listing"}
              </p>
            )}
            {kind === "Supplies" ? (
              e.note.split("\n").map((line, i) => {
                const key = e.id + "-" + i;
                return (
                  <p key={key}>
                    <label>
                      <input
                        type="checkbox"
                        checked={packed.includes(key)}
                        onChange={() => pack(packed.includes(key) ? packed.filter((k) => k !== key) : [...packed, key])}
                      />{" "}
                      {line}
                    </label>
                  </p>
                );
              })
            ) : (
              <p style={{ whiteSpace: "pre-wrap" }}>{e.note}</p>
            )}
            {e.hasPhoto &&
              (photos[e.id] ? (
                <img src={photos[e.id]} alt={e.title} style={{ maxWidth: "100%" }} />
              ) : (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const { photo } = await apiFetch<{ photo: string | null }>("/field/photo/" + e.id);
                      if (!photo) throw Error("No photo attached");
                      setPhotos({ ...photos, [e.id]: photo });
                    })
                  }
                >
                  View photo
                </button>
              ))}
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                if (confirm("Delete this private entry and its photo?"))
                  void run(async () => {
                    await apiFetch("/field/entries/" + e.id, { method: "DELETE" });
                    reload();
                  });
              }}
            >
              Delete
            </button>
          </article>
        );
      })}
    </section>
  );
}
