function toDate(value: Date | string | null | undefined) {
  return value instanceof Date ? value : new Date(value ?? 0);
}

export function logFindOrdinal(text: string | null | undefined): number | null {
  if (!text) {
    return null;
  }

  const patterns = [
    /(?:^|[\s([{])#\s*(\d{1,7})\b/m,
    /(?:^|[\s([{])(?:fund|find|found|fynd|hittad|hittade|funn|funnit)\s*(?:(?:nr|no)\.?\s*|number\s*)?#?\s*(\d{1,7})\b/im
  ];
  for (const pattern of patterns) {
    const value = Number(pattern.exec(text)?.[1]);
    if (Number.isSafeInteger(value) && value > 0) {
      return value;
    }
  }
  return null;
}

export function logTimeMinutes(text: string | null | undefined): number | null {
  if (!text) {
    return null;
  }

  const match =
    /(?:^|\n)\s*(?:time|tid|kl(?:ockan)?)\s*[:.]?\s*(\d{1,2})[:.](\d{2})\b/im.exec(text) ??
    /^\s*(\d{1,2})[:.](\d{2})\b/m.exec(text);
  if (!match) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? hour * 60 + minute : null;
}

export function sortFindsChronologically<T extends {
  foundAt?: Date | string | null;
  logText?: string | null;
  ordinal?: number | null;
  logTime?: number | null;
}>(finds: T[]): T[] {
  const sorted = finds
    .map((find, inputIndex) => ({
      find,
      inputIndex,
      ordinal: find.ordinal ?? logFindOrdinal(find.logText),
      logTime: find.logTime ?? logTimeMinutes(find.logText)
    }))
    .sort(
      (a, b) =>
        toDate(a.find.foundAt).getTime() - toDate(b.find.foundAt).getTime() ||
        a.inputIndex - b.inputIndex
    );

  for (let start = 0; start < sorted.length; ) {
    const timestamp = toDate(sorted[start]!.find.foundAt).getTime();
    let end = start + 1;
    while (end < sorted.length && toDate(sorted[end]!.find.foundAt).getTime() === timestamp) {
      end += 1;
    }

    const tied = sorted.slice(start, end);
    const reorderKnownSlots = (key: "ordinal" | "logTime"): boolean => {
      const knownSlots = tied
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => item[key] !== null);
      if (knownSlots.length < 2) {
        return false;
      }
      const ordered = knownSlots
        .map(({ item }) => item)
        .sort((a, b) => a[key]! - b[key]! || a.inputIndex - b.inputIndex);
      knownSlots.forEach(({ index }, orderedIndex) => {
        tied[index] = ordered[orderedIndex]!;
      });
      return true;
    };

    if (!reorderKnownSlots("ordinal")) {
      reorderKnownSlots("logTime");
    }
    sorted.splice(start, tied.length, ...tied);
    start = end;
  }

  return sorted.map(({ find }) => find);
}

export function officialCacheMilestones(): Set<number> {
  return new Set([
    1,
    5,
    10,
    25,
    50,
    75,
    100,
    ...Array.from({ length: 9 }, (_, index) => (index + 2) * 100),
    1000,
    ...Array.from({ length: 9 }, (_, index) => (index + 2) * 1000),
    10000,
    ...Array.from({ length: 9 }, (_, index) => (index + 2) * 10000)
  ]);
}
