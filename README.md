# codex-inspector: DevTools for Codex CLI in your terminal

```
npx codex-inspector show last        # turn table: tokens (input, cached, output, reasoning), context %, tools, compaction
npx codex-inspector context last     # context fill per turn, compaction markers, "why did it forget?"
npx codex-inspector failures last    # non-zero exits, failed patches, denied/timed-out commands (exit 1 if any, for CI)
npx codex-inspector report last --redact --open    # one self-contained HTML file
npx codex-inspector watch            # follow a live session
```

- **Reads `<CODEX_HOME|~/.codex>/sessions/**/rollout-*.jsonl`** directly. `last` picks the newest session (`--here` or `--cwd DIR` limits it to a folder); an id prefix or a path also works.
- **Terminal first, no server.** `--json` on `list`, `show` and `failures`. The visual view is `report`: one HTML file with inline CSS and an inline SVG chart, escaped content, strict CSP, nothing listening on a port. `--redact` masks keys, tokens, emails and your home path (counts printed); `--redact-pattern REGEX` adds your own.
- **Tokens as recorded.** Per turn = the change in `total_token_usage` across the turn. `input` is fresh input (`input_tokens` minus `cached_input_tokens`). Context % = the last request's input tokens over `model_context_window`.
- **Estimated mix is labelled** (characters / 4); it is not a measurement. No dollar costs. No attempt to decode encrypted reasoning.
- Unknown line types are kept, a half-written last line is retried, so a live file never breaks it.
- `prune` is a dry run; `--yes` moves old sessions to `~/.local/state/codex-inspector/trash` (never deletes).

Exit codes: 0 ok, 1 failures found, 2 usage, 3 session not found.

## Limits

- The local Codex rollouts used while building were short (no tool calls or `token_count` events). Tool, exit-code, patch and token parsing follow the documented Codex protocol and are covered only by fixtures written from it.
- Exit codes are read from `exec_command_end` events or the `function_call_output` text (`Exit code:` header or JSON metadata); other Codex versions may differ.

MIT licensed.
