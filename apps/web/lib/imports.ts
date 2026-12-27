import { ImportSource, ImportStatus, type ImportReceipt } from "@geostats/shared";

export type ImportListItem = {
  id: string;
  fileName: string;
  source: ImportSource;
  status: ImportStatus;
  createdAt: string;
  errorMessage: string | null;
  receipt?: ImportReceipt | null;
  retryable?: boolean;
};

export type ImportsResponse = {
  imports: ImportListItem[];
};

export const sourceLabels: Record<string, string> = {
  MY_FINDS_GPX: "My Finds GPX",
  MY_HIDES_GPX: "My Hides GPX",
  POCKET_QUERY: "Pocket Query",
  MANUAL_GPX: "Manual GPX",
  GEOCACHING_API: "Geocaching JSON",
  GSAK: "GSAK",
  GEOSTATS_EXPORT: "Geostats transfer",
};

const ACTIVE_IMPORT_STATUSES = new Set<ImportStatus>([
  ImportStatus.UPLOADED,
  ImportStatus.QUEUED,
  ImportStatus.PROCESSING
]);

export function hasActiveImports(imports: Pick<ImportListItem, "status">[]) {
  return imports.some((item) => ACTIVE_IMPORT_STATUSES.has(item.status));
}
