import { BadRequestException } from "@nestjs/common";
import type { Prisma } from "@geostats/db";

export const MAX_JOURNAL_ENTRIES = 2000;
export const MAX_JOURNAL_PHOTO_BYTES = 24 * 1024 * 1024;

// Call after writing under the account lock. Counting persisted rows lets
// repeat restores skip duplicates even when the journal is exactly full.
export async function checkJournalCapacity(tx: Prisma.TransactionClient, userId: string) {
  const [usage] = await tx.$queryRaw<Array<{ entries: number; bytes: bigint }>>`
    SELECT count(*)::int AS entries, coalesce(sum(octet_length(photo)), 0) AS bytes
    FROM "FieldEntry" WHERE "userId" = ${userId}
  `;
  if (usage!.entries > MAX_JOURNAL_ENTRIES)
    throw new BadRequestException("Journal limit reached. Keep up to 2,000 entries.");
  if (usage!.bytes > MAX_JOURNAL_PHOTO_BYTES)
    throw new BadRequestException("Journal photos exceed 24 MiB. Remove some photos and try again.");
}
