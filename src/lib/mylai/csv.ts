/**
 * CSV reader that follows RFC 4180: fields may be wrapped in double quotes, and a quoted
 * field may contain the delimiter, line breaks and doubled quotes ("").
 */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let started = false; // the current row has at least one character or delimiter
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      started = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
      started = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      if (started || field !== "") {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = "";
      started = false;
    } else {
      field += ch;
      started = true;
    }
  }
  if (started || field !== "") {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** First row as column names, the others as records. */
export function csvToRecords(text: string, delimiter = ","): { columns: string[]; rows: Record<string, string>[] } {
  const all = parseCsv(text, delimiter);
  const header = all[0];
  if (!header) return { columns: [], rows: [] };
  const columns = header.map((name, i) => name.trim() || `column_${i + 1}`);
  const rows = all.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    columns.forEach((name, i) => {
      record[name] = cells[i] ?? "";
    });
    return record;
  });
  return { columns, rows };
}
