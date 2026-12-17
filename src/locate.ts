import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Found {
  file: string;
  mtimeMs: number;
  size: number;
}

export class NotFound extends Error {}

export const sessionsDir = (): string =>
  join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");

export function all(dir = sessionsDir()): Found[] {
  const out: Found[] = [];
  const walk = (d: string, depth: number): void => {
    if (!existsSync(d) || depth > 6) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) walk(p, depth + 1);
      else if (/^rollout-.*\.jsonl$/.test(n)) out.push({ file: p, mtimeMs: st.mtimeMs, size: st.size });
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function firstLineCwd(file: string): string {
  const buf = Buffer.alloc(16384);
  const fd = openSync(file, "r");
  try {
    const n = readSync(fd, buf, 0, buf.length, 0);
    const line = buf.toString("utf8", 0, n).split("\n")[0] ?? "";
    const payload = (JSON.parse(line) as { payload?: { cwd?: string } }).payload;
    return payload?.cwd ?? "";
  } catch {
    return "";
  } finally {
    closeSync(fd);
  }
}

/** A path, an id prefix, or "last" (optionally only sessions started in `cwd`). */
export function resolve(ref: string, opts: { cwd?: string; dir?: string } = {}): string {
  if (existsSync(ref) && statSync(ref).isFile()) return ref;
  let list = all(opts.dir);
  if (opts.cwd) list = list.filter((f) => firstLineCwd(f.file) === opts.cwd);
  if (ref === "last") {
    const f = list[0];
    if (!f)
      throw new NotFound(opts.cwd ? `no Codex session found for ${opts.cwd}` : "no Codex sessions found");
    return f.file;
  }
  const hit = list.find((f) => f.file.includes(ref));
  if (!hit) throw new NotFound(`no session matches "${ref}"`);
  return hit.file;
}
