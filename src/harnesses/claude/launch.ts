import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type Launch, type LaunchOptions, type RemoteOptions, type RunResult, inUserUnit } from "../common/launch.ts";

const addDirArgs = (dirs: string[]) => (dirs.length ? ["--add-dir", ...dirs] : []);

export function launchClaude(o: LaunchOptions): Launch {
  return {
    command: "claude",
    args: [
      "-p", o.prompt, ...addDirArgs(o.addDirs), "--model", o.model, "--output-format", "json",
      ...(o.write ? ["--dangerously-skip-permissions"] : [
        "--tools", "Read,Grep,Glob,WebFetch,WebSearch", "--strict-mcp-config",
        "--allowedTools", "Read,Grep,Glob,WebFetch,WebSearch",
      ]),
      ...(o.effort ? ["--effort", o.effort] : []),
    ],
  };
}

export function launchClaudeRemote(o: RemoteOptions): Launch {
  return inUserUnit(o, {
    command: "claude",
    args: [
      "--rc", "--no-chrome", "--name", o.name, "--session-id", o.id, ...addDirArgs(o.addDirs), "--model", o.model,
      "--permission-mode", "auto", ...(o.effort ? ["--effort", o.effort] : []), o.prompt,
    ],
  });
}

const claudeConfig = () => join(process.env.CLAUDE_CONFIG_DIR ?? homedir(), ".claude.json");

export function claudeTrusted(dir: string, config = claudeConfig()): boolean {
  let projects: Record<string, { hasTrustDialogAccepted?: unknown }> = {};
  try {
    projects = JSON.parse(readFileSync(config, "utf8"))?.projects ?? {};
  } catch {
    return false;
  }
  for (let d = resolve(dir); ; d = dirname(d)) {
    if (projects[d]?.hasTrustDialogAccepted === true) return true;
    if (dirname(d) === d) return false;
  }
}

export function claudeResult(stdout: string): RunResult {
  try {
    const r = JSON.parse(stdout);
    return { id: r.session_id ?? null, reply: r.result ?? null };
  } catch {
    return { id: null, reply: null };
  }
}
