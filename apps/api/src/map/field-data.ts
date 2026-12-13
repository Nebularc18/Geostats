import { BadRequestException } from "@nestjs/common";
export function text(value: unknown, max: number, optional = false) {
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim()))
    throw new BadRequestException("Check the length of your entry");
  return value.trim();
}
const code = /^GC[A-Z0-9]{1,15}$/;
export function codes(input: unknown, allowed?: string[]) {
  if (!Array.isArray(input) || input.length > 100) throw new BadRequestException("Choose up to 100 stops");
  const list = [...new Set(input.map((c) => text(c, 17).toUpperCase()))];
  if (list.some((c) => !code.test(c) || (allowed && !allowed.includes(c))))
    throw new BadRequestException("Check the GC codes");
  return list;
}
export function entryData(body: Record<string, unknown>) {
  const kind = text(body?.kind, 20),
    day = text(body.day, 10),
    title = text(body.title, 150),
    note = text(body.note, 4000, true);
  const date = new Date(day);
  if (
    !["DNF", "Trip", "Reminder", "Maintenance", "Supplies", "Outing"].includes(kind) ||
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== day ||
    (["DNF", "Maintenance", "Supplies"].includes(kind) && !code.test(title))
  )
    throw new BadRequestException("Check the date, category and GC code");
  const photo = body.photo ? text(body.photo, 800000) : null;
  if (photo && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo))
    throw new BadRequestException("Use a smaller JPEG");
  return { kind, day, title, note, photo };
}
export function latestListingFind(raw: unknown) {
  function record(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  }
  const root = record(raw),
    ext = record(root.extensions);
  const cache = record(root["groundspeak:cache"] ?? root.cache ?? ext["groundspeak:cache"] ?? ext.cache);
  const logs = record(cache["groundspeak:logs"] ?? cache.logs);
  const items = logs["groundspeak:log"] ?? logs.log;
  let latest = "";
  for (const row of Array.isArray(items) ? items : [items]) {
    const log = record(row),
      type = log["groundspeak:type"] ?? log.type,
      date = log["groundspeak:date"] ?? log.date;
    if (
      typeof type === "string" &&
      type.toLowerCase() === "found it" &&
      typeof date === "string" &&
      /^\d{4}-\d\d-\d\d/.test(date) &&
      date.slice(0, 10) > latest
    )
      latest = date.slice(0, 10);
  }
  return latest || undefined;
}
