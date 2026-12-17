import type { Item, Row } from "./parse.ts";

export interface Tokens {
  input: number;
  cached: number;
  output: number;
  reasoning: number;
}

export interface Tool {
  name: string;
  command: string;
  callId: string;
  ok: boolean | null;
  exit_code: number | null;
  ms: number | null;
  output: string;
  kind: "exec" | "patch" | "other";
}

export interface Turn {
  n: number;
  at: string;
  prompt: string;
  tokens: Tokens;
  context_pct: number | null;
  context_tokens: number | null;
  window: number | null;
  tools: Tool[];
  compacted: boolean;
}

export interface Session {
  id: string;
  cwd: string;
  model: string;
  started_at: string;
  cli_version: string;
  turns: Turn[];
  rateLimits: Row | null;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const WRAPPERS = ["<environment_context>", "<user_instructions>", "<system-reminder>"];

function usage(u: unknown): Tokens & { total: number; rawInput: number } {
  const r = (u ?? {}) as Row;
  const cached = num(r.cached_input_tokens);
  return {
    input: Math.max(0, num(r.input_tokens) - cached),
    cached,
    output: num(r.output_tokens),
    reasoning: num(r.reasoning_output_tokens),
    total: num(r.total_tokens),
    rawInput: num(r.input_tokens),
  };
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  return (Array.isArray(content) ? (content as Row[]) : []).map((c) => text(c.text)).join("");
}

function commandOf(args: string): string {
  try {
    const a = JSON.parse(args) as Row;
    const c = a.command ?? a.cmd;
    const s = Array.isArray(c) ? c.join(" ") : text(c);
    return s.replace(/^bash -lc /, "");
  } catch {
    return args.slice(0, 120);
  }
}

/** Exit code and duration from a function_call_output: JSON `{output, metadata}` or text with an "Exit code:" header. */
export function outcome(output: string): { exit: number | null; ms: number | null; body: string } {
  try {
    const j = JSON.parse(output) as {
      output?: string;
      metadata?: { exit_code?: number; duration_seconds?: number };
    };
    if (j && typeof j === "object" && j.metadata)
      return {
        exit: typeof j.metadata.exit_code === "number" ? j.metadata.exit_code : null,
        ms:
          typeof j.metadata.duration_seconds === "number"
            ? Math.round(j.metadata.duration_seconds * 1000)
            : null,
        body: text(j.output),
      };
  } catch {
    // plain text output
  }
  const e = /Exit code:\s*(-?\d+)/.exec(output);
  const w = /Wall time:\s*([\d.]+)\s*seconds?/.exec(output);
  return { exit: e ? Number(e[1]) : null, ms: w ? Math.round(Number(w[1]) * 1000) : null, body: output };
}

export function buildSession(items: Item[]): Session {
  const s: Session = {
    id: "",
    cwd: "",
    model: "",
    started_at: "",
    cli_version: "",
    turns: [],
    rateLimits: null,
  };
  let cur: Turn | null = null;
  let prevTotal: Tokens = { input: 0, cached: 0, output: 0, reasoning: 0 };
  let runTotal: Tokens = { input: 0, cached: 0, output: 0, reasoning: 0 };
  let sawUserEvent = false;
  const calls = new Map<string, Tool>();
  const start = (at: string, prompt: string): Turn => {
    prevTotal = { ...runTotal };
    const t: Turn = {
      n: s.turns.length + 1,
      at,
      prompt: prompt.replace(/\s+/g, " ").trim().slice(0, 160),
      tokens: { input: 0, cached: 0, output: 0, reasoning: 0 },
      context_pct: null,
      context_tokens: null,
      window: null,
      tools: [],
      compacted: false,
    };
    s.turns.push(t);
    return t;
  };
  for (const it of items) {
    const p = it.payload;
    if (it.type === "session_meta") {
      s.id = text(p.id) || s.id;
      s.cwd = text(p.cwd);
      s.started_at = text(p.timestamp) || it.at;
      s.cli_version = text(p.cli_version);
    } else if (it.type === "turn_context") {
      s.model = text(p.model) || s.model;
    } else if (it.type === "compacted") {
      if (cur) cur.compacted = true;
    } else if (it.type === "event_msg") {
      const k = text(p.type);
      if (k === "user_message") {
        sawUserEvent = true;
        cur = start(it.at, text(p.message));
      } else if (k === "token_count") {
        const info = (p.info ?? null) as Row | null;
        if (p.rate_limits) s.rateLimits = p.rate_limits as Row;
        if (info && cur) {
          const total = usage(info.total_token_usage);
          runTotal = {
            input: total.input,
            cached: total.cached,
            output: total.output,
            reasoning: total.reasoning,
          };
          cur.tokens = {
            input: Math.max(0, total.input - prevTotal.input),
            cached: Math.max(0, total.cached - prevTotal.cached),
            output: Math.max(0, total.output - prevTotal.output),
            reasoning: Math.max(0, total.reasoning - prevTotal.reasoning),
          };
          const last = usage(info.last_token_usage);
          const window = num(info.model_context_window) || null;
          cur.window = window;
          cur.context_tokens = last.rawInput || null;
          cur.context_pct = window && last.rawInput ? Math.round((last.rawInput * 1000) / window) / 10 : null;
        }
      } else if (k === "exec_command_end" && cur) {
        const t = calls.get(text(p.call_id));
        const dur = (p.duration ?? null) as Row | null;
        const ms = dur ? Math.round(num(dur.secs) * 1000 + num(dur.nanos) / 1e6) : null;
        if (t) {
          t.exit_code = typeof p.exit_code === "number" ? p.exit_code : t.exit_code;
          t.ok = t.exit_code === null ? t.ok : t.exit_code === 0;
          t.ms = ms ?? t.ms;
          t.output = text(p.aggregated_output) || t.output;
        }
      } else if (k === "patch_apply_end" && cur) {
        const t = calls.get(text(p.call_id)) ?? {
          name: "apply_patch",
          command: "apply_patch",
          callId: text(p.call_id),
          ok: null,
          exit_code: null,
          ms: null,
          output: "",
          kind: "patch" as const,
        };
        t.ok = p.success === true;
        t.output = text(p.stderr) || text(p.stdout);
        if (!calls.has(t.callId)) {
          cur.tools.push(t);
          calls.set(t.callId, t);
        }
      }
    } else if (it.type === "response_item") {
      const k = text(p.type);
      if (k === "message" && p.role === "user" && !sawUserEvent) {
        const t = messageText(p.content);
        if (t && !WRAPPERS.some((w) => t.trim().startsWith(w))) cur = start(it.at, t);
      } else if ((k === "function_call" || k === "custom_tool_call" || k === "local_shell_call") && cur) {
        const name = text(p.name) || (k === "local_shell_call" ? "shell" : "tool");
        const args = text(p.arguments) || text(p.input);
        const kind =
          name === "apply_patch"
            ? "patch"
            : name === "shell" || name === "exec_command" || name === "local_shell"
              ? "exec"
              : "other";
        const tool: Tool = {
          name,
          command: kind === "exec" ? commandOf(args) : name,
          callId: text(p.call_id) || text(p.id),
          ok: null,
          exit_code: null,
          ms: null,
          output: "",
          kind,
        };
        cur.tools.push(tool);
        calls.set(tool.callId, tool);
      } else if ((k === "function_call_output" || k === "custom_tool_call_output") && cur) {
        const t = calls.get(text(p.call_id));
        if (t) {
          const raw = typeof p.output === "string" ? p.output : JSON.stringify(p.output ?? "");
          const o = outcome(raw);
          if (t.exit_code === null) t.exit_code = o.exit;
          if (t.ms === null) t.ms = o.ms;
          if (t.ok === null && t.exit_code !== null) t.ok = t.exit_code === 0;
          t.output = t.output || o.body;
        }
      }
    }
  }
  return s;
}
