import { spawn } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { contextRows, estimateMix } from "./context.ts";
import { failures } from "./failures.ts";
import { all, firstLineCwd, NotFound, resolve } from "./locate.ts";
import { type Item, parseLines } from "./parse.ts";
import { candidates, moveToTrash } from "./prune.ts";
import { Redactor } from "./redact.ts";
import { renderReport } from "./report.ts";
import { bar, colorOn, cut, fmt, paint, table } from "./table.ts";
import { buildSession, type Session } from "./turns.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  isTTY: boolean;
}

const OPTIONS = {
  json: { type: "boolean" },
  cwd: { type: "string" },
  here: { type: "boolean" },
  out: { type: "string", short: "o" },
  redact: { type: "boolean" },
  "redact-pattern": { type: "string", multiple: true },
  open: { type: "boolean" },
  "older-than": { type: "string" },
  yes: { type: "boolean" },
  once: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

export const COMMANDS: [string, string][] = [
  ["list [--json]", "Recent Codex sessions"],
  [
    "show [REF] [--json]",
    "Turn table: tokens (input, cached, output, reasoning), context %, tools, compaction",
  ],
  ["context [REF]", "Context fill per turn with compaction markers and an estimated mix"],
  [
    "failures [REF] [--json]",
    "Non-zero exits, failed patches, denied and timed-out commands (exit 1 if any)",
  ],
  ["report [REF] [-o FILE] [--redact] [--open]", "One self-contained HTML file"],
  ["watch [REF]", "Follow a live session and print each finished turn"],
  ["prune [--older-than DAYS] [--yes]", "Move old sessions to a trash folder (dry run by default)"],
];

export const help = (): string =>
  [
    "Usage: codex-inspector <command> [REF]",
    "REF: a rollout path, a session id prefix, or `last` (default). --cwd DIR / --here limit `last` to a folder.",
    "",
    ...COMMANDS.map(([u, d]) => `  ${u.padEnd(46)} ${d}`),
    "",
    "Exit codes: 0 ok, 1 failures found, 2 usage, 3 session not found",
  ].join("\n");

export function load(file: string): Session {
  return buildSession(parseLines(readFileSync(file, "utf8")).items);
}

const showJson = (s: Session): unknown => ({
  session: { id: s.id, cwd: s.cwd, model: s.model, started_at: s.started_at, cli_version: s.cli_version },
  turns: s.turns.map((t) => ({
    n: t.n,
    at: t.at,
    prompt: t.prompt,
    tokens: t.tokens,
    context_pct: t.context_pct,
    tools: t.tools.map((x) => ({ name: x.name, ok: x.ok, exit_code: x.exit_code, ms: x.ms })),
    compacted: t.compacted,
  })),
});

export function showTable(s: Session): string {
  return table(
    ["#", "prompt", "input", "cached", "output", "reason", "ctx%", "tools", "fail", "C"],
    s.turns.map((t) => [
      String(t.n),
      cut(t.prompt, 38),
      fmt(t.tokens.input),
      fmt(t.tokens.cached),
      fmt(t.tokens.output),
      fmt(t.tokens.reasoning),
      t.context_pct === null ? "?" : `${t.context_pct}`,
      String(t.tools.length),
      String(t.tools.filter((x) => x.ok === false).length),
      t.compacted ? "C" : "",
    ]),
    [0, 2, 3, 4, 5, 6, 7, 8],
  );
}

export function watchStep(file: string, state: { offset: number; items: Item[]; printed: number }): string[] {
  const size = statSync(file).size;
  if (size < state.offset) {
    state.offset = 0;
    state.items = [];
    state.printed = 0;
  }
  if (size > state.offset) {
    const buf = readFileSync(file).subarray(state.offset);
    const parsed = parseLines(buf.toString("utf8"));
    state.offset += parsed.consumed;
    state.items.push(...parsed.items);
  }
  const s = buildSession(state.items);
  const lines: string[] = [];
  for (const t of s.turns.slice(state.printed, Math.max(0, s.turns.length - 1))) {
    lines.push(
      `turn ${t.n}: ${cut(t.prompt, 50)} | in ${fmt(t.tokens.input)} cached ${fmt(t.tokens.cached)} out ${fmt(t.tokens.output)} | ctx ${t.context_pct ?? "?"}% | ${t.tools.length} tools, ${t.tools.filter((x) => x.ok === false).length} failed`,
    );
    state.printed++;
  }
  return lines;
}

export async function main(argv: string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    io.err(`error: ${(error as Error).message}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ref = "last"] = positionals;
  if (values.help || !command) {
    io.out(help());
    return command || values.help ? 0 : 2;
  }
  const color = colorOn(io.isTTY);
  try {
    if (command === "list") {
      const list = all().slice(0, 30);
      if (values.json)
        io.out(
          JSON.stringify(
            list.map((f) => ({
              file: f.file,
              id: basename(f.file, ".jsonl").replace(/^rollout-[\dT-]+-/, ""),
              cwd: firstLineCwd(f.file),
              modified: new Date(f.mtimeMs).toISOString(),
              bytes: f.size,
            })),
            null,
            2,
          ),
        );
      else
        io.out(
          table(
            ["modified", "id", "cwd", "size"],
            list.map((f) => [
              new Date(f.mtimeMs).toISOString().slice(0, 16).replace("T", " "),
              basename(f.file, ".jsonl")
                .replace(/^rollout-[\dT-]+-/, "")
                .slice(0, 13),
              cut(firstLineCwd(f.file), 50),
              fmt(f.size),
            ]),
            [3],
          ),
        );
      return 0;
    }
    if (command === "prune") {
      const days = Number(values["older-than"] ?? 30);
      if (!Number.isFinite(days) || days < 0) throw new RangeError("--older-than must be a number of days");
      const list = candidates(days);
      for (const f of list) io.out(`${values.yes ? "moving" : "would move"} ${f.file}`);
      if (values.yes) {
        const dest = moveToTrash(list);
        io.out(`moved ${dest.length} session(s) to the trash folder (move them back to restore)`);
      } else
        io.out(
          `${list.length} session(s) older than ${days} days. Add --yes to move them to the trash folder.`,
        );
      return 0;
    }
    const file = resolve(ref, { cwd: values.here ? io.cwd : values.cwd });
    if (command === "watch") {
      const state = { offset: 0, items: [] as Item[], printed: 0 };
      for (const l of watchStep(file, state)) io.out(l);
      if (values.once) return 0;
      await new Promise<void>((done) => {
        const t = setInterval(() => {
          for (const l of watchStep(file, state)) io.out(l);
        }, 1000);
        process.once("SIGINT", () => {
          clearInterval(t);
          done();
        });
      });
      return 0;
    }
    const s = load(file);
    if (command === "show") {
      if (values.json) io.out(JSON.stringify(showJson(s), null, 2));
      else {
        io.out(`${s.cwd} · ${s.model || "model ?"} · cli ${s.cli_version || "?"} · ${s.turns.length} turns`);
        io.out(showTable(s));
      }
      return 0;
    }
    if (command === "context") {
      for (const r of contextRows(s)) {
        const pct = r.pct ?? 0;
        const tag = r.compacted
          ? paint(color, "33", " compacted")
          : r.dropped
            ? paint(color, "31", " fill dropped")
            : "";
        io.out(
          `#${String(r.turn).padEnd(3)} ${paint(color, pct >= 90 ? "31" : pct >= 70 ? "33" : "32", bar(pct))} ${r.pct === null ? "?" : `${r.pct}%`}${r.tokens !== null ? ` (${fmt(r.tokens)}${r.window ? `/${fmt(r.window)}` : ""})` : ""}${tag}`,
        );
      }
      const mix = estimateMix(s);
      io.out(
        `\nestimated mix (chars/4, not measured): user text ~${fmt(mix.user_text)}, tool output ~${fmt(mix.tool_output)}, commands ~${fmt(mix.commands)} tokens`,
      );
      return 0;
    }
    if (command === "failures") {
      const f = failures(s);
      if (values.json) io.out(JSON.stringify(f, null, 2));
      else if (f.length === 0) io.out("no failed commands or patches");
      else
        io.out(
          table(
            ["turn", "kind", "exit", "command", "excerpt"],
            f.map((x) => [
              String(x.turn),
              x.kind,
              x.exit_code === null ? "-" : String(x.exit_code),
              cut(x.command, 40),
              cut(x.excerpt, 60),
            ]),
            [0],
          ),
        );
      return f.length > 0 ? 1 : 0;
    }
    if (command === "report") {
      const redactor =
        values.redact || values["redact-pattern"] ? new Redactor(values["redact-pattern"] ?? []) : null;
      const html = renderReport(s, redactor ? (t) => redactor.apply(t) : undefined);
      const out = values.out ?? `codex-inspector-${basename(file, ".jsonl").slice(-8)}.html`;
      writeFileSync(out, html);
      io.out(out);
      if (redactor) io.err(`redacted: ${redactor.report()}`);
      if (values.open) {
        const [cmd, args] =
          process.platform === "darwin"
            ? ["open", [out]]
            : process.platform === "win32"
              ? ["cmd", ["/c", "start", "", out]]
              : ["xdg-open", [out]];
        spawn(cmd as string, args as string[], { stdio: "ignore", detached: true })
          .on("error", () => undefined)
          .unref();
      }
      return 0;
    }
    io.err(`error: unknown command "${command}". Run codex-inspector --help`);
    return 2;
  } catch (error) {
    if (error instanceof NotFound) {
      io.err(`error: ${error.message}`);
      return 3;
    }
    io.err(`error: ${(error as Error).message}`);
    return 2;
  }
}
