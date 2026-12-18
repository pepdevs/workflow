import { type Session, type Turn, UNNAMED_MODELS } from "../model.ts";
import { branchesOf, callCost, launchOf, modelCounts, primaryModel, rootThread, rootTurnCalls, rootTurns, sum, turnCalls } from "../facts.ts";
import { ProvenanceCall } from "../repos/provenance.ts";
import { ADAPTER_OF, type Range, loadAll, parseWhen } from "./find.ts";
import { day } from "./format.ts";
import { toolFlagHistory } from "./status.ts";

export const EXPORT_SCHEMA = 2;
export const PROMPTS_SCHEMA = 1;

type Tokens = { input: number; cacheRead: number; cacheWrite: number; output: number };

export type ExportRow = {
  day: string;
  harness: string;
  model: string | null;
  skill: string | null;
  repository: string | null;
  sessions: number;
  tokens: Tokens;
  costUsd: number | null;
  wallSeconds: number;
};

const named = (model: string | null) => (model === null || UNNAMED_MODELS.has(model) ? null : model);

const top = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

function mainModel(s: Session): string | null {
  const root = rootThread(s);
  const count = (inRoot: boolean) => topModel(s.modelCalls.filter((c) => c.purpose === "turn" && (!inRoot || c.threadId === root)));
  return count(true) ?? count(false) ?? named(rootTurns(s).findLast((t) => named(t.model ?? null))?.model ?? null);
}

export function topModel(calls: Session["modelCalls"]): string | null {
  const counts = new Map<string, number>();
  for (const c of calls) for (const [model, n] of modelCounts(c)) if (named(model)) counts.set(model, (counts.get(model) ?? 0) + n);
  return top(counts);
}

export const startOf = (s: Session) => {
  const times = [...rootTurns(s).map((t) => t.startedAt), ...s.modelCalls.map((c) => c.startedAt ?? c.endedAt)];
  return times.length ? Math.min(...times) : null;
};

export const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

export function exportCommand(flags: Record<string, string>, base: string | undefined, now: number): string {
  const when: Range = parseWhen(flags.d ?? "30", now);
  const loaded = loadAll(base, when.from);
  const launchers = new Set(loaded.map((s) => launchOf(s)?.parent).filter((p) => p != null).map((p) => `${p!.harness}:${p!.id}`));
  const provenance = new ProvenanceCall();
  const rows = new Map<string, ExportRow>();
  const rowFor = (d: string, harness: string, model: string | null, skill: string | null, repository: string | null) => {
    const key = JSON.stringify([d, harness, model, skill, repository]);
    if (!rows.has(key)) rows.set(key, { day: d, harness, model, skill, repository, sessions: 0, tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, costUsd: 0, wallSeconds: 0 });
    return rows.get(key)!;
  };
  for (const s of loaded) {
    const start = startOf(s);
    if (start === null || start < when.from || start >= when.to) continue;
    const harness = ADAPTER_OF[s.harness];
    const skill = launchOf(s)?.skill ?? (launchers.has(`${harness}:${s.id}`) ? "orchestrator" : null);
    const repository = provenance.repositoryName(s, base === undefined, start);
    const d = day(start);
    const main = rowFor(d, harness, mainModel(s), skill, repository);
    main.sessions += 1;
    main.wallSeconds += sum(rootTurns(s).map((t) => (t.endedAt ?? t.startedAt) - t.startedAt)) / 1000;
    for (const c of s.modelCalls) {
      const row = rowFor(d, harness, named(primaryModel(c)), skill, repository);
      const cost = callCost(c);
      row.costUsd = cost === null || row.costUsd === null ? null : row.costUsd + cost;
      if (c.compaction?.estimated) continue;
      for (const k of Object.keys(row.tokens) as (keyof Tokens)[]) row.tokens[k] += c.usage[k];
    }
  }
  const order = (r: ExportRow) => [r.day, r.harness, r.model ?? "", r.skill ?? "", r.repository ?? ""].join("\0");
  const out = [...rows.values()]
    .filter((r) => r.sessions > 0 || r.costUsd !== 0 || sum(Object.values(r.tokens)) > 0)
    .sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0))
    .map((r) => ({ ...r, costUsd: r.costUsd === null ? null : round(r.costUsd), wallSeconds: Math.round(r.wallSeconds) }));
  const totals = {
    sessions: sum(out.map((r) => r.sessions)),
    tokens: Object.fromEntries((["input", "cacheRead", "cacheWrite", "output"] as const).map((k) => [k, sum(out.map((r) => r.tokens[k]))])),
    costUsd: round(sum(out.map((r) => r.costUsd ?? 0))),
    unpricedRows: out.filter((r) => r.costUsd === null).length,
    wallSeconds: sum(out.map((r) => r.wallSeconds)),
  };
  return JSON.stringify({ schema: EXPORT_SCHEMA, range: { from: iso(when.from), to: iso(when.to) }, rows: out, totals }, null, 2);
}

const round = (usd: number) => Math.round(usd * 1e4) / 1e4;

export type PromptRow = {
  turn: string;
  at: string;
  model: string | null;
  outcome: Turn["outcome"];
  endedAt: string | null;
  costUsd: number | null;
  unpricedCalls: number;
  launch: boolean;
  text: string | null;
};

export type PromptSession = {
  session: string;
  day: string;
  startedAt: string;
  parent: string | null;
  harness: string;
  repository: string | null;
  skill: string | null;
  model: string | null;
  costUsd: number;
  unpricedCalls: number;
  tokens: Tokens;
  branches: string[];
  flags: { kind: string; at: string; detail: string }[];
  prompts: PromptRow[];
};

export const USAGE_APART: ReadonlySet<Session["harness"]> = new Set(["grok", "copilot"]);

const turnModel = (s: Session, t: Turn): string | null => topModel(turnCalls(s, t, false)) ?? named(t.model ?? null);

export const costOf = (calls: Session["modelCalls"]) => {
  const costs = calls.map(callCost);
  return { costUsd: round(sum(costs.filter((c) => c !== null))), unpricedCalls: costs.filter((c) => c === null).length };
};

const tokensOf = (calls: Session["modelCalls"]): Tokens => {
  const tokens: Tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  for (const c of calls) {
    if (c.compaction?.estimated) continue;
    for (const k of Object.keys(tokens) as (keyof Tokens)[]) tokens[k] += c.usage[k];
  }
  return tokens;
};

export function activeIn(s: Session, when: Range): boolean {
  const inRange = (ms: number) => ms >= when.from && ms < when.to;
  const start = startOf(s);
  return start !== null && (inRange(start) || rootTurns(s).some((t) => inRange(t.startedAt)));
}

export const byStart = <T extends { session: string; startedAt: string }>(a: T, b: T) =>
  (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : a.session < b.session ? -1 : 1);

export function promptsCommand(flags: Record<string, string>, base: string | undefined, now: number): string {
  const when: Range = parseWhen(flags.d ?? "30", now);
  const loaded = loadAll(base, when.from);
  const launchers = new Set(loaded.map((s) => launchOf(s)?.parent).filter((p) => p != null).map((p) => `${p!.harness}:${p!.id}`));
  const provenance = new ProvenanceCall();
  const sessions: PromptSession[] = [];
  for (const s of loaded) {
    if (!activeIn(s, when)) continue;
    const start = startOf(s)!;
    const turns = rootTurns(s);
    const harness = ADAPTER_OF[s.harness];
    const launch = launchOf(s);
    const session = `${harness}:${s.id}`;
    const owned = rootTurnCalls(s);
    sessions.push({
      session,
      day: day(start),
      startedAt: new Date(start).toISOString(),
      parent: launch?.parent ? `${launch.parent.harness}:${launch.parent.id}` : null,
      harness,
      repository: provenance.repositoryName(s, base === undefined, start),
      skill: launch?.skill ?? (launchers.has(session) ? "orchestrator" : null),
      model: mainModel(s),
      ...costOf(s.modelCalls),
      tokens: tokensOf(s.modelCalls),
      branches: branchesOf(s),
      flags: toolFlagHistory(s).map((f) => ({ kind: f.kind, at: new Date(f.at).toISOString(), detail: f.detail })),
      prompts: turns.flatMap((t, i) => {
        if (t.trigger !== "prompt") return [];
        const calls = owned.get(t.id)!;
        return [{
          turn: t.id,
          at: new Date(t.startedAt).toISOString(),
          model: turnModel(s, t),
          outcome: t.outcome,
          endedAt: t.endedAt === null ? null : new Date(t.endedAt).toISOString(),
          ...(calls.length === 0 && USAGE_APART.has(s.harness) ? { costUsd: null, unpricedCalls: 0 } : costOf(calls)),
          launch: i === 0 && launch !== null,
          text: t.promptText,
        }];
      }),
    });
  }
  sessions.sort(byStart);
  return JSON.stringify({ schema: PROMPTS_SCHEMA, range: { from: iso(when.from), to: iso(when.to) }, sessions }, null, 2);
}
