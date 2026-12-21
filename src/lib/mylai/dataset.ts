import { csvToRecords } from "./csv";

export type DatasetRow = Record<string, unknown>;
export interface Dataset {
  name: string;
  format: string;
  size: number;
  columns: string[];
  rows: DatasetRow[];
}

export const DATASET_EXTENSIONS = ["csv", "jsonl", "json", "txt", "md"] as const;

export class DatasetError extends Error {
  constructor(public code: "unsupported" | "empty" | "invalid") {
    super(code);
  }
}

const columnsOf = (rows: DatasetRow[]) => [...new Set(rows.flatMap((r) => Object.keys(r ?? {})))];

/** Read a dataset file on this computer: CSV, JSONL, JSON, TXT or MD. */
export function parseDatasetText(name: string, text: string, size: number, semicolon: boolean): Dataset {
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  let rows: DatasetRow[] = [];
  let columns: string[] = [];
  try {
    if (ext === "csv") {
      const parsed = csvToRecords(text, semicolon ? ";" : ",");
      rows = parsed.rows;
      columns = parsed.columns;
    } else if (ext === "jsonl") {
      rows = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as DatasetRow);
      columns = columnsOf(rows);
    } else if (ext === "json") {
      const parsed: unknown = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : ((parsed as { data?: unknown; rows?: unknown }).data ?? (parsed as { rows?: unknown }).rows ?? [parsed]);
      rows = (Array.isArray(list) ? list : [list]).filter((r): r is DatasetRow => typeof r === "object" && r !== null);
      columns = columnsOf(rows);
    } else if (ext === "txt" || ext === "md") {
      rows = text.split(/\r?\n\s*\r?\n/).filter((p) => p.trim()).map((p) => ({ text: p.trim() }));
      columns = ["text"];
    } else {
      throw new DatasetError("unsupported");
    }
  } catch (error) {
    if (error instanceof DatasetError) throw error;
    throw new DatasetError("invalid");
  }
  if (!rows.length) throw new DatasetError("empty");
  return { name, format: ext.toUpperCase(), size, columns, rows };
}
