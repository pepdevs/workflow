import { spawnSync } from "node:child_process";
import { constants, fchmodSync, mkdirSync, openSync, readFileSync, writeSync, closeSync } from "node:fs";
import { join } from "node:path";
import type { LaunchRecord } from "../../model.ts";
import { ARCHIVE_ROOT } from "./logs.ts";

export type LaunchOptions = { model: string; prompt: string; write: boolean; effort: string | null; addDirs: string[] };
export type Launch = { command: string; args: string[] };
export type RunResult = { id: string | null; reply: string | null };

export type RemoteOptions = {
  model: string; prompt: string; effort: string | null; name: string; id: string;
  unit: string; cwd: string; env: Record<string, string>; maxSeconds: number | null; addDirs: string[];
};
export type RemoteState = { logged: boolean; url: string | null };
export type Remote = { launch: (o: RemoteOptions) => Launch; state: (id: string) => RemoteState; trusted: (dir: string, config?: string) => boolean };

export const unitOf = (id: string) => `wf-${id}`;

export const UNITS = {
  active: (unit: string): boolean => spawnSync("systemctl", ["--user", "is-active", "--quiet", unit]).status === 0,
  stop: (unit: string): string | null => {
    const r = spawnSync("systemctl", ["--user", "stop", "--no-block", unit], { encoding: "utf8" });
    return r.status === 0 ? null : (r.stderr ?? "").trim() || `code ${r.status}`;
  },
};

const launchFile = (harness: string, id: string) => join(ARCHIVE_ROOT, "launches", harness, `${id}.json`);

export function writeLaunchRecord(harness: string, id: string, record: LaunchRecord): void {
  const file = launchFile(harness, id);
  mkdirSync(join(ARCHIVE_ROOT, "launches", harness), { recursive: true, mode: 0o700 });
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    fchmodSync(fd, 0o600);
    writeSync(fd, `${JSON.stringify(record)}\n`);
  } finally {
    closeSync(fd);
  }
}

export function readLaunchRecord(harness: string, id: string): LaunchRecord | null {
  if (!/^[\w-]+$/.test(id)) return null;
  let v: any;
  try {
    v = JSON.parse(readFileSync(launchFile(harness, id), "utf8"));
  } catch {
    return null;
  }
  const text = (x: unknown) => typeof x === "string" && x.length > 0;
  if (!v || typeof v !== "object" || !(v.skill === null || text(v.skill))) return null;
  if (!(v.parent === null || (text(v.parent?.harness) && text(v.parent?.id)))) return null;
  return {
    skill: v.skill, parent: v.parent && { harness: v.parent.harness, id: v.parent.id },
    ...(text(v.plan) ? { plan: v.plan } : {}), ...(text(v.repo) ? { repo: v.repo } : {}), ...(text(v.commit) ? { commit: v.commit } : {}),
  };
}

export function inUserUnit(o: Pick<RemoteOptions, "unit" | "cwd" | "env" | "maxSeconds">, launch: Launch): Launch {
  const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
  return {
    command: "systemd-run",
    args: [
      "--user", "--quiet", "--collect", `--unit=${o.unit}`, `--working-directory=${o.cwd}`,
      ...(o.maxSeconds === null ? [] : [`--property=RuntimeMaxSec=${o.maxSeconds}`]),
      ...Object.entries(o.env).map(([k, v]) => `--setenv=${k}=${v}`),
      "script", "-qfec", [launch.command, ...launch.args].map(quote).join(" "), "/dev/null",
    ],
  };
}

export const jsonLines = (stdout: string): any[] =>
  stdout.split("\n").flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l)] : [];
    } catch {
      return [];
    }
  });
