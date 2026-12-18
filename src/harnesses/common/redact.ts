import { classifyApiError, shellCategory, shellProgram } from "../../catalog.ts";
import { skillFromPath } from "./logs.ts";

export const skillPath = (skill: string) => `skills/${skill}/SKILL.md`;

export const TEXT = "<text>";

const TOKEN = /^[A-Za-z0-9_.:+@-]{0,80}$/;

const KEEP_KEYS = new Set(["model", "modelID", "modelId", "providerID", "provider"]);

export function redactJson(value: unknown, textKeys: Set<string>, inText = false, key = ""): unknown {
  if (typeof value === "string") return (!inText && TOKEN.test(value)) || KEEP_KEYS.has(key) ? value : TEXT;
  if (Array.isArray(value)) return value.map((v) => redactJson(v, textKeys, inText));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, v] of Object.entries(value)) {
      const key = TOKEN.test(k) ? k : `<key-${++n}>`;
      out[key] = redactJson(v, textKeys, inText || textKeys.has(k), k);
    }
    return out;
  }
  return value;
}

export function redactCommand(command: string): string {
  const skill = /apply_patch|>\s*\S*SKILL\.md/.test(command) ? null : skillFromPath(command);
  return [
    shellProgram(command) || "sh",
    shellCategory(command) === "file_write" ? "-i" : null,
    "...",
    skill ? skillPath(skill) : null,
  ]
    .filter(Boolean)
    .join(" ");
}

const ERROR_PHRASES: Record<string, string> = {
  usage_limit: "usage limit",
  rate_limit: "rate limit",
  overloaded: "overloaded",
  stream_terminated: "terminated",
  connection: "connect",
  unauthorized: "unauthorized",
  server_error: "server",
};
export function redactError(text: string, status: number | null = null): string {
  return ERROR_PHRASES[classifyApiError(text, status)] ?? "<error>";
}
