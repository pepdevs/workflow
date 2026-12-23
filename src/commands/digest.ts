import { type ModelCall, type Session, type ToolCall } from "../model.ts";
import { branchesOf, launchOf, rootThread, rootTurns, sum, threadLabels } from "../facts.ts";
import { ProvenanceCall } from "../repos/provenance.ts";
import { ADAPTER_OF, type Range, loadAll, parseWhen } from "./find.ts";
import { activeIn, iso, startOf, topModel } from "./export.ts";
import { day, dur, oneLine, tok } from "./format.ts";

const ASK_WIDTH = 200;
const WHAT_WIDTH = 60;
const PURPOSE_WIDTH = 160;
const SHELL_WORDS = 3;
const LEADING_CD = /^\s*cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|"']+)\s*(?:&&|;|\n)\s*/;

const baseName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;

const plainWord = (word: string) => word.length <= 40 && !/^-|[=$"'`@;|&<>()*?]|:\/\//.test(word);

function shellWhat(command: string): string {
  const words = (command.replace(LEADING_CD, "").split("\n")[0] ?? "").trim().split(/\s+/);
  while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words.shift();
  const [program, ...rest] = words;
  if (!program) return "shell";
  const named = [baseName(program)];
  for (const word of rest) {
    if (named.length === SHELL_WORDS || !plainWord(word)) break;
    named.push(word.includes("/") ? baseName(word) : word);
  }
  return named.join(" ");
}

export function stepWhat(t: ToolCall): string {
  if (t.command !== null) return oneLine(shellWhat(t.command), WHAT_WIDTH);
  if (t.web !== null) return t.web.action;
  const path = t.paths[0];
  return oneLine(path === undefined ? t.name : `${t.name} ${baseName(path)}`, WHAT_WIDTH);
}

const callTokens = (c: ModelCall) => c.usage.input + c.usage.cacheRead + c.usage.cacheWrite + c.usage.output;

function stepTokens(s: Session, steps: ToolCall[]): Map<ToolCall, number | null> {
  const out = new Map<ToolCall, number | null>();
  const calls = s.modelCalls.filter((c) => c.purpose === "turn" && !c.compaction);
  const units = new Map<string, { tokens: number; steps: ToolCall[] }>();
  const unit = (key: string, tokens: number) => {
    if (!units.has(key)) units.set(key, { tokens, steps: [] });
    return units.get(key)!;
  };
  for (const t of steps) {
    const aggregate = calls.find((c) => c.kind === "turn_aggregate" && c.threadId === t.threadId && c.turnId === t.turnId && t.turnId !== null);
    const issuer = aggregate ?? (t.startedAt === null ? undefined : calls
      .filter((c) => c.kind !== "turn_aggregate" && c.threadId === t.threadId && c.endedAt <= t.startedAt!)
      .reduce<ModelCall | undefined>((latest, c) => (latest === undefined || c.endedAt >= latest.endedAt ? c : latest), undefined));
    if (issuer === undefined) out.set(t, null);
    else unit(`${issuer.id}\0${issuer.threadId}\0${issuer.turnId}`, callTokens(issuer)).steps.push(t);
  }
  for (const u of units.values()) for (const t of u.steps) out.set(t, Math.round(u.tokens / u.steps.length));
  return out;
}

function digestOf(s: Session, provenance: ProvenanceCall, launchers: Set<string>, base: string | undefined): { startedAt: number; session: string; text: string } {
  const start = startOf(s)!;
  const harness = ADAPTER_OF[s.harness];
  const session = `${harness}:${s.id}`;
  const root = rootThread(s);
  const labels = threadLabels(s);
  const steps = s.toolCalls.filter((t) => t.origin === "model").sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity));
  const tokens = stepTokens(s, steps);
  const turns = rootTurns(s);
  const ask = turns.find((t) => t.trigger === "prompt" && t.promptText !== null)?.promptText ?? null;
  const skill = launchOf(s)?.skill ?? (launchers.has(session) ? "orchestrator" : null);
  const ends = [...turns.map((t) => t.endedAt ?? t.startedAt), ...steps.map((t) => t.endedAt ?? t.startedAt ?? start)];
  const seconds = ends.length ? Math.max(0, Math.max(...ends) - start) : 0;
  const total = sum(s.modelCalls.filter((c) => !c.compaction?.estimated).map(callTokens));
  const header = [
    `session ${session}`,
    `repository ${provenance.repositoryName(s, base === undefined, start) ?? "-"}`,
    `skill ${skill ?? "-"}`,
    `model ${topModel(s.modelCalls.filter((c) => c.purpose === "turn")) ?? "-"}`,
    `started ${iso(start)}`,
    `time ${dur(seconds)}`,
    `steps ${steps.length}`,
    `tokens ${tok(total)}`,
  ].join("  ");
  const branches = branchesOf(s);
  const lines = [header];
  if (branches.length) lines.push(`branches ${branches.join(", ")}`);
  lines.push(`ask ${ask === null ? "-" : oneLine(ask, ASK_WIDTH)}`);
  steps.forEach((t, i) => {
    const at = t.startedAt === null ? "-" : dur(t.startedAt - start);
    const took = t.startedAt !== null && t.endedAt !== null ? dur(t.endedAt - t.startedAt) : "-";
    const who = t.threadId === root ? "main" : labels.get(t.threadId) ?? "subagent";
    const used = tokens.get(t);
    lines.push([String(i + 1), at, took, who, t.category, t.status === "failed" ? "FAILED" : "ok", stepWhat(t), used === null || used === undefined ? "-" : tok(used), t.description === null ? "-" : oneLine(t.description, PURPOSE_WIDTH)].join(" | "));
  });
  return { startedAt: start, session, text: lines.join("\n") };
}

export function digestCommand(flags: Record<string, string>, base: string | undefined, now: number): string {
  const when: Range = parseWhen(flags.d ?? "14", now);
  const loaded = loadAll(base, when.from);
  const launchers = new Set(loaded.map((s) => launchOf(s)?.parent).filter((p) => p != null).map((p) => `${p!.harness}:${p!.id}`));
  const provenance = new ProvenanceCall();
  const digests = loaded.filter((s) => activeIn(s, when)).map((s) => digestOf(s, provenance, launchers, base))
    .sort((a, b) => a.startedAt - b.startedAt || (a.session < b.session ? -1 : 1));
  const head = `digest ${day(when.from)}..${Number.isFinite(when.to) ? day(when.to) : ""}  sessions ${digests.length}  steps: n | at | took | thread | category | result | what | tokens | purpose`;
  return [head, ...digests.map((d) => d.text)].join("\n\n");
}
