import { mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { all, type Found } from "./locate.ts";

export const trashDir = (): string =>
  join(
    process.env.CODEX_INSPECTOR_STATE ??
      join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "codex-inspector"),
    "trash",
  );

export function candidates(olderThanDays: number, now = Date.now(), dir?: string): Found[] {
  return all(dir).filter((f) => now - f.mtimeMs > olderThanDays * 86_400_000);
}

/** Move to the trash folder (never deleted); returns the destinations. */
export function moveToTrash(files: Found[], trash = trashDir()): string[] {
  mkdirSync(trash, { recursive: true });
  return files.map((f) => {
    const dest = join(trash, basename(f.file));
    renameSync(f.file, dest);
    return dest;
  });
}
