export type Row = Record<string, unknown>;

export interface Item {
  at: string;
  type: string;
  payload: Row;
}

export interface Parsed {
  items: Item[];
  /** Bytes consumed: a half-written last line is left for the next read. */
  consumed: number;
}

/** JSONL -> items. Unknown line types are kept (as their own type); only complete lines are consumed. */
export function parseLines(text: string): Parsed {
  const end = text.lastIndexOf("\n");
  const complete = end === -1 ? "" : text.slice(0, end + 1);
  const items: Item[] = [];
  for (const line of complete.split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Row;
      const payload = row.payload && typeof row.payload === "object" ? (row.payload as Row) : {};
      items.push({
        at: typeof row.timestamp === "string" ? row.timestamp : "",
        type: typeof row.type === "string" ? row.type : "other",
        payload,
      });
    } catch {
      // a corrupt middle line is skipped
    }
  }
  return { items, consumed: Buffer.byteLength(complete) };
}
