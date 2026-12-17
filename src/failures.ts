import type { Session } from "./turns.ts";

export interface Failure {
  turn: number;
  kind: "exit" | "patch" | "denied" | "timeout";
  command: string;
  exit_code: number | null;
  excerpt: string;
}

const DENIED = /(rejected by user|denied|not permitted|user declined|approval (?:was )?(?:denied|rejected))/i;
const TIMEOUT = /(timed out|timeout)/i;

export function failures(s: Session): Failure[] {
  const out: Failure[] = [];
  for (const t of s.turns) {
    for (const x of t.tools) {
      const excerpt = x.output.split("\n").filter(Boolean).slice(0, 3).join(" | ").slice(0, 240);
      let kind: Failure["kind"] | null = null;
      if (x.kind === "patch" && x.ok === false) kind = "patch";
      else if (DENIED.test(x.output) && x.ok !== true) kind = "denied";
      else if (TIMEOUT.test(x.output) && x.ok !== true) kind = "timeout";
      else if (x.exit_code !== null && x.exit_code !== 0) kind = "exit";
      if (kind) out.push({ turn: t.n, kind, command: x.command, exit_code: x.exit_code, excerpt });
    }
  }
  return out;
}
