import type { Session } from "./turns.ts";

export interface ContextRow {
  turn: number;
  pct: number | null;
  tokens: number | null;
  window: number | null;
  compacted: boolean;
  /** Fill dropped by more than a quarter against the previous turn: the agent probably forgot something. */
  dropped: boolean;
}

export function contextRows(s: Session): ContextRow[] {
  let prev: number | null = null;
  return s.turns.map((t) => {
    const dropped = prev !== null && t.context_tokens !== null && t.context_tokens < prev * 0.75;
    if (t.context_tokens !== null) prev = t.context_tokens;
    return {
      turn: t.n,
      pct: t.context_pct,
      tokens: t.context_tokens,
      window: t.window,
      compacted: t.compacted,
      dropped,
    };
  });
}

/** A labelled estimate of what sits in the context (chars / 4), from the text the session file holds. */
export function estimateMix(s: Session): Record<"user_text" | "tool_output" | "commands", number> {
  let user = 0;
  let out = 0;
  let cmd = 0;
  for (const t of s.turns) {
    user += t.prompt.length;
    for (const x of t.tools) {
      out += x.output.length;
      cmd += x.command.length;
    }
  }
  return { user_text: Math.round(user / 4), tool_output: Math.round(out / 4), commands: Math.round(cmd / 4) };
}
