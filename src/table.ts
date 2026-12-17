// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape sequences start with ESC
const stripAnsi = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, "");

export function table(headers: string[], rows: string[][], right: number[] = []): string {
  const w = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => stripAnsi(r[i] ?? "").length)));
  const line = (r: string[]): string =>
    r
      .map((c, i) => (right.includes(i) ? c.padStart(w[i] as number) : c.padEnd(w[i] as number)))
      .join("  ")
      .trimEnd();
  return [line(headers), line(w.map((x) => "-".repeat(x))), ...rows.map(line)].join("\n");
}

export const bar = (pct: number, width = 20): string => {
  const n = Math.round((Math.max(0, Math.min(100, pct)) / 100) * width);
  return "█".repeat(n) + "░".repeat(width - n);
};

export const colorOn = (tty: boolean): boolean => tty && !process.env.NO_COLOR;
export const paint = (on: boolean, code: string, s: string): string =>
  on ? `\u001b[${code}m${s}\u001b[0m` : s;
export const fmt = (n: number): string => n.toLocaleString("en-US");
export const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
