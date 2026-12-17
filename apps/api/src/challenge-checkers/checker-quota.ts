import { PayloadTooLargeException } from "@nestjs/common";
import type { Prisma } from "@geostats/db";

// Serialize writes for one owner. Check the actual JSONB after writing so
// replacements and duplicate-skipping restores only pay for stored rows.
export async function lockCheckerOwner(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
}

export async function enforceCheckerQuota(tx: Prisma.TransactionClient, userId: string) {
  const [usage] = await tx.$queryRaw<{ total: bigint; bytes: bigint }[]>`
    SELECT count(*) AS total, coalesce(sum(octet_length(rules::text)), 0) AS bytes
    FROM challenge_checkers WHERE user_id = ${userId}`;
  if (Number(usage!.total) > 1000 || Number(usage!.bytes) > 16 * 1024 * 1024)
    throw new PayloadTooLargeException("Each account can save up to 1,000 checkers and 16 MiB of checker rules and data.");
}
