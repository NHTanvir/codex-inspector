import { homedir } from "node:os";

const RULES: [string, RegExp][] = [
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["anthropic-key", /sk-ant-[A-Za-z0-9_-]{16,}/g],
  ["openai-key", /sk-(?:proj-)?[A-Za-z0-9_-]{20,}/g],
  ["github-token", /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g],
  ["aws-access-key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["bearer", /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/gi],
  ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ["url-credentials", /(?<=:\/\/)[^\s/:@]*:[^\s/@]+(?=@)/g],
  ["email", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
];

export class Redactor {
  counts = new Map<string, number>();
  private extra: RegExp[];

  constructor(
    extra: string[] = [],
    private home = homedir(),
  ) {
    this.extra = extra.map((p) => new RegExp(p, "g"));
  }

  private bump(name: string, n: number): void {
    if (n) this.counts.set(name, (this.counts.get(name) ?? 0) + n);
  }

  apply(text: string): string {
    let out = text;
    for (const [name, rx] of RULES)
      out = out.replace(rx, () => {
        this.bump(name, 1);
        return `[redacted:${name}]`;
      });
    this.extra.forEach((rx, i) => {
      out = out.replace(rx, () => {
        this.bump(`custom-${i + 1}`, 1);
        return "[redacted:custom]";
      });
    });
    if (this.home.length > 1 && out.includes(this.home)) {
      this.bump("home-path", out.split(this.home).length - 1);
      out = out.split(this.home).join("~");
    }
    return out;
  }

  report(): string {
    return (
      [...this.counts]
        .map(([k, v]) => `${k}: ${v}`)
        .sort()
        .join(", ") || "nothing matched"
    );
  }
}
