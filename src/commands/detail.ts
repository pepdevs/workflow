// uc-25: each session's turns, tool calls, subagents, context and compactions over
// time as JSON, for a consumer that draws one session over time. No prompt text,
// tool input or output, or path.
import { type ModelCall, type Session, type Thread, type Turn } from "../model.ts";
import { contextOf, rootThread, rootTurnCalls, rootTurns, spawnedThreads } from "../facts.ts";
import { ADAPTER_OF, type Range, loadAll, parseWhen } from "./find.ts";
import { USAGE_APART, activeIn, byStart, costOf, iso, startOf, topModel } from "./export.ts";

// Raise when a field changes meaning or goes away; consumers check it before reading.
export const DETAIL_SCHEMA = 1;

type Cost = { costUsd: number | null; unpricedCalls: number };

export type DetailTurn = Cost & {
  // 1-based position among the session's root turns, as wf turns numbers them.
  index: number;
  // The turn id wf prompts prints as `turn`.
  id: string;
  trigger: Turn["trigger"];
  startedAt: string;
  endedAt: string | null;
  outcome: Turn["outcome"];
};

export type DetailSubagent = Cost & {
  id: string;
  type: string | null;
  model: string | null;
  startedAt: string | null;
  endedAt: string | null;
  // Index of the root turn that started it, or null when none did.
  turn: number | null;
};

export type DetailTool = {
  startedAt: string | null;
  durationMs: number | null;
  category: string;
  name: string;
  failed: boolean;
  // `main`, or the id of the subagent it ran in.
  thread: string;
  turn: number | null;
};

export type DetailSession = {
  session: string;
  harness: string;
  startedAt: string;
  effort: string | null;
  contextLimit: number | null;
  turns: DetailTurn[];
  subagents: DetailSubagent[];
  tools: DetailTool[];
  context: { at: string; tokens: number }[];
  compactions: { at: string; trigger: string | null; before: number | null; after: number | null }[];
};

const isoOrNull = (ms: number | null | undefined) => (ms == null ? null : iso(ms));

// The effort most root-thread turn calls used, else most calls of any thread.
function effortOf(s: Session): string | null {
  const root = rootThread(s);
  const most = (calls: ModelCall[]) => {
    const counts = new Map<string, number>();
    for (const c of calls) if (c.effort) counts.set(c.effort, (counts.get(c.effort) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const turnCalls = s.modelCalls.filter((c) => c.purpose === "turn");
  return most(turnCalls.filter((c) => c.threadId === root)) ?? most(turnCalls);
}

// The root turn that started each subagent: the turn of the tool call that spawned
// it, through the subagent that spawned it when nested; else the turn whose spawned
// threads hold it; else the latest root turn started by its first event.
function subagentTurns(s: Session, turns: Turn[], firstAt: (t: Thread) => number | null): Map<string, Turn | null> {
  const root = rootThread(s);
  const out = new Map<string, Turn | null>();
  const spawnerOf = new Map(s.toolCalls.filter((t) => t.spawnsThreadId).map((t) => [t.spawnsThreadId!, t]));
  const reach = turns.map((t) => spawnedThreads(s, t));
  const resolve = (thread: Thread, seen: Set<string>): Turn | null => {
    if (out.has(thread.id)) return out.get(thread.id)!;
    if (seen.has(thread.id)) return null;
    seen.add(thread.id);
    const spawner = spawnerOf.get(thread.id) ?? s.toolCalls.find((t) => t.id === thread.spawnedByToolCallId);
    let turn: Turn | null = null;
    if (spawner?.threadId === root) turn = turns.find((t) => t.id === spawner.turnId) ?? null;
    else if (spawner) {
      const parent = s.threads.find((t) => t.id === spawner.threadId);
      turn = parent ? resolve(parent, seen) : null;
    }
    turn ??= turns.find((_, i) => reach[i]!.has(thread.id)) ?? null;
    const at = firstAt(thread);
    if (turn === null && at !== null) turn = turns.findLast((t) => t.startedAt <= at) ?? null;
    out.set(thread.id, turn);
    return turn;
  };
  for (const t of s.threads) if (t.parentId !== null) resolve(t, new Set());
  return out;
}

function detailOf(s: Session): DetailSession {
  const root = rootThread(s);
  const turns = rootTurns(s);
  const indexOf = new Map(turns.map((t, i) => [t.id, i + 1]));
  const owned = rootTurnCalls(s);
  const subagents = s.threads.filter((t) => t.parentId !== null);
  const times = (thread: Thread) => {
    const starts = [
      ...s.turns.filter((t) => t.threadId === thread.id).map((t) => t.startedAt),
      ...s.modelCalls.filter((c) => c.threadId === thread.id).map((c) => c.startedAt ?? c.endedAt),
      ...s.toolCalls.filter((t) => t.threadId === thread.id && t.startedAt !== null).map((t) => t.startedAt!),
    ];
    const ends = [
      ...s.turns.filter((t) => t.threadId === thread.id && t.endedAt !== null).map((t) => t.endedAt!),
      ...s.modelCalls.filter((c) => c.threadId === thread.id).map((c) => c.endedAt),
      ...s.toolCalls.filter((t) => t.threadId === thread.id && t.endedAt !== null).map((t) => t.endedAt!),
    ];
    return { start: starts.length ? Math.min(...starts) : null, end: ends.length ? Math.max(...ends) : null };
  };
  const startedBy = subagentTurns(s, turns, (t) => times(t).start);
  const turnOf = (threadId: string, turnId: string | null): number | null => {
    if (threadId === root) return turnId === null ? null : indexOf.get(turnId) ?? null;
    const turn = startedBy.get(threadId);
    return turn ? indexOf.get(turn.id)! : null;
  };
  const compactionCalls = s.modelCalls.filter((c) => c.threadId === root && c.purpose === "compaction")
    .map((c) => ({ ms: c.endedAt, trigger: c.compaction?.trigger ?? null, before: c.compaction?.preTokens ?? null, after: c.compaction?.postTokens ?? null }));
  const compactionEvents = s.compactions.filter((c) => c.threadId === root)
    .map((c) => ({ ms: c.endedAt, trigger: c.trigger, before: c.preTokens, after: c.postTokens }));
  const context = s.modelCalls.filter((c) => c.threadId === root && c.purpose === "turn").flatMap((c) => {
    const tokens = contextOf(c);
    const at = c.kind === "turn_aggregate" ? c.contextObservation?.at ?? c.endedAt : c.endedAt;
    return tokens === null ? [] : [{ ms: at, tokens }];
  });
  const byMs = <T extends { ms: number }>(xs: T[]) => xs.sort((a, b) => a.ms - b.ms);
  return {
    session: `${ADAPTER_OF[s.harness]}:${s.id}`,
    harness: ADAPTER_OF[s.harness],
    startedAt: iso(startOf(s)!)!,
    effort: effortOf(s),
    contextLimit: s.contextLimit ?? null,
    turns: turns.map((t, i) => {
      const calls = owned.get(t.id)!;
      return {
        index: i + 1,
        id: t.id,
        trigger: t.trigger,
        startedAt: iso(t.startedAt)!,
        endedAt: isoOrNull(t.endedAt),
        outcome: t.outcome,
        ...(calls.length === 0 && USAGE_APART.has(s.harness) ? { costUsd: null, unpricedCalls: 0 } : costOf(calls)),
      };
    }),
    subagents: subagents.map((thread) => {
      const calls = s.modelCalls.filter((c) => c.threadId === thread.id);
      const { start, end } = times(thread);
      const turn = startedBy.get(thread.id);
      return {
        id: thread.id,
        type: thread.agentType,
        model: topModel(calls.filter((c) => c.purpose === "turn")) ?? topModel(calls),
        startedAt: isoOrNull(start),
        endedAt: isoOrNull(end),
        ...(calls.length === 0 && USAGE_APART.has(s.harness) ? { costUsd: null, unpricedCalls: 0 } : costOf(calls)),
        turn: turn ? indexOf.get(turn.id)! : null,
      };
    }).sort((a, b) => (a.startedAt ?? "￿").localeCompare(b.startedAt ?? "￿")),
    // Calls without a start keep their logged order after those with one.
    tools: s.toolCalls.map((t, i) => ({ t, i })).sort((a, b) => (a.t.startedAt ?? Infinity) - (b.t.startedAt ?? Infinity) || a.i - b.i).map(({ t }) => ({
      startedAt: isoOrNull(t.startedAt),
      durationMs: t.startedAt !== null && t.endedAt !== null ? Math.max(0, t.endedAt - t.startedAt) : null,
      category: t.category,
      name: t.name,
      failed: t.status === "failed",
      thread: t.threadId === root ? "main" : t.threadId,
      turn: turnOf(t.threadId, t.turnId),
    })),
    context: byMs(context).map((c) => ({ at: iso(c.ms)!, tokens: c.tokens })),
    compactions: byMs([...compactionCalls, ...compactionEvents]).map((c) => ({ at: iso(c.ms)!, trigger: c.trigger, before: c.before, after: c.after })),
  };
}

// The sessions active in the range, each whole, as wf prompts selects them.
export function detailCommand(flags: Record<string, string>, base: string | undefined, now: number): string {
  const when: Range = parseWhen(flags.d ?? "30", now);
  const sessions = loadAll(base, when.from).filter((s) => activeIn(s, when)).map(detailOf).sort(byStart);
  return JSON.stringify({ schema: DETAIL_SCHEMA, range: { from: iso(when.from), to: iso(when.to) }, sessions }, null, 2);
}
