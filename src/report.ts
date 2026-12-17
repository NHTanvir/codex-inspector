import { contextRows } from "./context.ts";
import { failures } from "./failures.ts";
import type { Session } from "./turns.ts";

export const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const CSS =
  ":root{--bg:#fff;--fg:#1d2024;--mut:#667;--line:#dde;--card:#f6f7fa;--bad:#c53030;--ok:#2f855a;--bar:#4a7bd0}@media (prefers-color-scheme:dark){:root{--bg:#14161a;--fg:#e6e8ec;--mut:#9aa;--line:#2b2f36;--card:#1c1f25;--bar:#7ab4ff}}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}main{max-width:62rem;margin:0 auto;padding:1rem}.meta{color:var(--mut);font-size:.85rem}.card{border:1px solid var(--line);border-radius:.4rem;margin:.7rem 0;padding:.5rem .8rem;background:var(--card)}pre{overflow:auto;font-size:.82rem;margin:.3rem 0}.bad{color:var(--bad)}.ok{color:var(--ok)}svg{width:100%;height:auto}details{margin:.2rem 0}";

function chart(s: Session): string {
  const rows = contextRows(s);
  const w = 800;
  const h = 120;
  const bw = Math.max(2, Math.min(40, Math.floor(w / Math.max(1, rows.length)) - 2));
  const bars = rows
    .map((r, i) => {
      const pct = r.pct ?? 0;
      const bh = Math.round((Math.min(pct, 100) / 100) * (h - 20));
      const x = i * (bw + 2);
      return `<rect x="${x}" y="${h - bh}" width="${bw}" height="${bh}" fill="var(--bar)"><title>turn ${r.turn}: ${r.pct ?? "?"}%${r.compacted ? " (compacted)" : ""}</title></rect>${r.compacted ? `<text x="${x}" y="12" font-size="11" fill="var(--bad)">C</text>` : ""}`;
    })
    .join("");
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Context fill per turn">${bars}</svg>`;
}

export function renderReport(s: Session, redact: (t: string) => string = (t) => t): string {
  const r = redact;
  const fails = failures(s);
  const turns = s.turns
    .map((t) => {
      const tools = t.tools
        .map(
          (x) =>
            `<details><summary class="${x.ok === false ? "bad" : x.ok ? "ok" : ""}">${esc(r(x.name))} ${esc(r(x.command.slice(0, 100)))}${x.exit_code !== null ? ` · exit ${x.exit_code}` : ""}${x.ms !== null ? ` · ${x.ms} ms` : ""}</summary><pre>${esc(r(x.output.slice(0, 4000)))}</pre></details>`,
        )
        .join("");
      return `<div class="card" id="turn-${t.n}"><strong>Turn ${t.n}</strong> <span class="meta">${esc(t.at)} · in ${t.tokens.input.toLocaleString()} · cached ${t.tokens.cached.toLocaleString()} · out ${t.tokens.output.toLocaleString()} · reasoning ${t.tokens.reasoning.toLocaleString()} · context ${t.context_pct ?? "?"}%${t.compacted ? " · compacted" : ""}</span><p>${esc(r(t.prompt))}</p>${tools}</div>`;
    })
    .join("");
  const failList = fails
    .map(
      (f) =>
        `<li><a href="#turn-${f.turn}">turn ${f.turn}</a> ${esc(f.kind)}: <code>${esc(r(f.command))}</code>${f.exit_code !== null ? ` (exit ${f.exit_code})` : ""} ${esc(r(f.excerpt))}</li>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>codex-inspector report</title><style>${CSS}</style></head><body><main><h1>Codex session</h1><p class="meta">${esc(r(s.cwd))} · ${esc(s.model)} · cli ${esc(s.cli_version)} · ${esc(s.started_at)} · ${s.turns.length} turns</p><h2>Context fill per turn</h2>${chart(s)}<h2>Failures (${fails.length})</h2><ul>${failList || "<li>none</li>"}</ul><h2>Turns</h2>${turns}</main></body></html>`;
}
