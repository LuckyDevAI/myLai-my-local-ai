/** Flat YAML (one `key: value` per line) for the training configuration file. */
export type FlatValue = string | number | boolean;

export function toYaml(data: Record<string, FlatValue>, header?: string): string {
  const lines = header ? header.split("\n").map((l) => `# ${l}`) : [];
  for (const [key, value] of Object.entries(data)) {
    lines.push(`${key}: ${typeof value === "string" ? JSON.stringify(value) : String(value)}`);
  }
  return lines.join("\n") + "\n";
}

export function fromYaml(text: string): Record<string, FlatValue> {
  const out: Record<string, FlatValue> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf(":");
    if (at < 1) continue;
    const key = line.slice(0, at).trim();
    let value = line.slice(at + 1).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (value.startsWith('"')) {
      try {
        out[key] = String(JSON.parse(value));
      } catch {
        out[key] = value.replace(/^"|"$/g, "");
      }
      continue;
    }
    if (value.startsWith("'")) value = value.replace(/^'|'$/g, "");
    else value = value.replace(/\s+#.*$/, "");
    if (value === "true" || value === "false") out[key] = value === "true";
    else if (value !== "" && !Number.isNaN(Number(value))) out[key] = Number(value);
    else out[key] = value;
  }
  return out;
}
