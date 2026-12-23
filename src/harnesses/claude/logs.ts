import { existsSync, readFileSync, readdirSync, statSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { classifyApiError, shellCategory, toolCategory } from "../../catalog.ts";
import { emptySession, type ModelCall, type Session, type ToolCall, type Turn } from "../../model.ts";
import { type LoadOptions, type SessionRef, archiveDir, cachedByRoots, resultFromReply, skillFromPath, resultSize, toolTarget, UNKNOWN_SIZE, turnTriggerFromText, unionFiles } from "../common/logs.ts";

export const CLAUDE_LIVE = join(homedir(), ".claude", "projects");
const CLAUDE_JOBS = join(homedir(), ".claude", "jobs");
export const claudeRoots = () => [CLAUDE_LIVE, archiveDir("claude")];
export const isClaudeLog = (rel: string) => rel.endsWith(".jsonl") || rel.endsWith(".meta.json");

const claudeIndex = cachedByRoots((roots) => unionFiles(roots, isClaudeLog));

export function findClaudeJobs(prefix: string, roots?: string[]): string[] {
  const dirs = roots ? roots.map((root) => join(root, "jobs")) : [CLAUDE_JOBS];
  return dirs.flatMap((dir) => existsSync(dir) ? readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => {
      const state = join(dir, entry.name, "state.json");
      if (!existsSync(state)) throw new Error(`Claude Code job ${entry.name} has no state.json`);
      const id = JSON.parse(readFileSync(state, "utf8")).resumeSessionId;
      if (typeof id !== "string" || !id) throw new Error(`Claude Code job ${entry.name} has no resumeSessionId`);
      return id;
    }) : []);
}

type RootLog = { rel: string; file: string; stat: Stats };
const rootLogsByIndex = new WeakMap<Map<string, string>, Map<string, RootLog>>();

function rootLogs(index: Map<string, string>): Map<string, RootLog> {
  let byId = rootLogsByIndex.get(index);
  if (byId) return byId;
  byId = new Map();
  for (const [rel, file] of [...index].sort(([a], [b]) => a.localeCompare(b))) {
    if (rel.split(sep).length !== 2 || !rel.endsWith(".jsonl")) continue;
    const id = basename(rel, ".jsonl");
    const stat = statSync(file);
    const kept = byId.get(id);
    if (!kept || stat.size > kept.stat.size) byId.set(id, { rel, file, stat });
  }
  rootLogsByIndex.set(index, byId);
  return byId;
}

export function listClaude(roots = claudeRoots()): SessionRef[] {
  return [...rootLogs(claudeIndex(roots, true))]
    .map(([id, { file, stat }]) => ({ ref: file, id, updatedAt: stat.mtimeMs }))
    .sort((a, b) => a.ref.localeCompare(b.ref));
}

export function claudeRemoteState(id: string, live = CLAUDE_LIVE): { logged: boolean; url: string | null } {
  let projects: string[] = [];
  try {
    projects = readdirSync(live);
  } catch {}
  const file = projects.map((p) => join(live, p, `${id}.jsonl`)).find((f) => existsSync(f));
  if (!file) return { logged: false, url: null };
  const records = readFileSync(file, "utf8").split("\n").flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l)] : [];
    } catch {
      return [];
    }
  });
  const bridge = records.find((r) => r?.type === "system" && r.subtype === "bridge_status" && typeof r.url === "string" && r.url.startsWith("https:"));
  return { logged: records.some((r) => r?.type === "user"), url: bridge?.url ?? null };
}

function findClaudeSession(idOrPath: string, roots: string[]): string {
  const index = claudeIndex(roots);
  const byId = rootLogs(index).get(idOrPath);
  if (byId) return byId.rel;
  for (const [rel, file] of index) if (file === idOrPath) return rel;
  throw new Error(`no Claude Code session matches ${idOrPath}`);
}

export function sessionFiles(idOrPath: string, roots: string[]): [string, string][] {
  const index = claudeIndex(roots);
  const rootRel = findClaudeSession(idOrPath, roots);
  const subPrefix = join(rootRel.replace(/\.jsonl$/, ""), "subagents") + sep;
  const isSubagentLog = (rel: string) => rel.startsWith(subPrefix) && !rel.slice(subPrefix.length).includes(sep);
  return [[rootRel, index.get(rootRel)!], ...[...index].filter(([rel]) => isSubagentLog(rel)).sort()];
}

export function readRecords(file: string): any[] {
  return parseRecords(readFileSync(file, "utf8"), new Set());
}

function parseRecords(text: string, seen: Set<string>): any[] {
  return text
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => typeof r.uuid !== "string" || (!seen.has(r.uuid) && seen.add(r.uuid)));
}

const INTERRUPTED = "[Request interrupted by user";
const REMINDERS = /<system-reminder\b[^>]*>[^]*?<\/system-reminder>/g;

function blocksPrompt(blocks: any[]): string | null {
  if (!blocks.every((b) => b?.type === "text" || b?.type === "image")) return null;
  const typed = blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "").replace(REMINDERS, "").trim()).filter(Boolean).join("\n");
  if (typed.startsWith(INTERRUPTED)) return null;
  return typed || (blocks.some((b) => b.type === "image") ? "[Image]" : null);
}

function promptOf(r: any): string | null {
  const content = r.message?.content;
  if (r.isMeta) return null;
  if (typeof content === "string") return content.startsWith("<local-command") ? null : content;
  return Array.isArray(content) ? blocksPrompt(content) : null;
}

const startsRootTurn = (r: any) => r.type === "user" && Boolean(r.timestamp) && promptOf(r) !== null;
const startsSubagentTurn = (r: any) => r.type === "user" && Boolean(r.timestamp);

const TURN_STARTS = ['"', '[{"type":"text"', '[{"type":"image"'].map((content) => Buffer.from(`"role":"user","content":${content}`));
const USER = Buffer.from('"type":"user","message":{"role":"user"');
const USER_BLOCKS = Buffer.from('"type":"user","message":{"role":"user","content":[');
const ASSISTANT = Buffer.from('"role":"assistant"');
const TIMESTAMP = Buffer.from('"timestamp":"');
const TOOL_USE = Buffer.from('{"type":"tool_use","id":"');
const TOOL_USE_ID = Buffer.from('"tool_use_id":"');
const ENVELOPE = Buffer.from('{"parentUuid":');
const HEAD_BYTES = 2048;

const isEnvelope = (buf: Buffer, start: number) => buf.compare(ENVELOPE, 0, ENVELOPE.length, start, start + ENVELOPE.length) === 0;
const holds = (buf: Buffer, start: number, end: number, needle: Buffer) => buf.subarray(start, Math.min(end, start + HEAD_BYTES)).indexOf(needle) >= 0;

function lineAt(buf: Buffer, start: number, end: number): number | null {
  const at = buf.lastIndexOf(TIMESTAMP, end - TIMESTAMP.length);
  return at < start ? null : Date.parse(buf.toString("latin1", at + TIMESTAMP.length, buf.indexOf(34, at + TIMESTAMP.length)));
}

function eachLineBack(buf: Buffer, before: number, visit: (start: number, end: number) => boolean | void): void {
  for (let end = before; end > 0; ) {
    const start = buf.lastIndexOf(10, end - 1) + 1;
    if (start < end && visit(start, end)) return;
    end = start - 1;
  }
}

function openToolLines(buf: Buffer, from: number, to: number): [number, number][] {
  const calls = new Map<string, [number, number]>();
  const answers = new Map<string, number>();
  const ids = (line: Buffer, needle: Buffer, each: (id: string) => void) => {
    for (let at = line.indexOf(needle); at >= 0; at = line.indexOf(needle, at + 1)) {
      each(line.toString("latin1", at + needle.length, line.indexOf(34, at + needle.length)));
    }
  };
  for (let start = from; start < to; ) {
    let end = buf.indexOf(10, start);
    if (end < 0 || end > to) end = to;
    const line = buf.subarray(start, end);
    if (isEnvelope(buf, start)) {
      if (holds(buf, start, end, USER_BLOCKS)) ids(line, TOOL_USE_ID, (id) => answers.set(id, start));
      else if (holds(buf, start, end, ASSISTANT)) ids(line, TOOL_USE, (id) => calls.has(id) || calls.set(id, [start, end]));
    }
    start = end + 1;
  }
  const lines = [...calls].filter(([id, [start]]) => !(answers.get(id)! > start)).map(([, line]) => line);
  return [...new Map(lines.map((l) => [l[0], l])).values()].sort((a, b) => a[0] - b[0]);
}

function lastCallStart(buf: Buffer): number {
  let seenAssistant = false;
  let cut = 0;
  eachLineBack(buf, buf.length, (start, end) => {
    if (!isEnvelope(buf, start)) return;
    if (!seenAssistant) seenAssistant = holds(buf, start, end, ASSISTANT);
    else if (holds(buf, start, end, USER)) return (cut = end + 1), true;
  });
  if (cut === 0) return 0;
  let oldest = Infinity;
  eachLineBack(buf, buf.length, (start, end) => {
    if (start < cut) return true;
    oldest = Math.min(oldest, lineAt(buf, start, end) ?? Infinity);
  });
  eachLineBack(buf, cut - 1, (start, end) => {
    if ((lineAt(buf, start, end) ?? Infinity) < oldest) return true;
    cut = start;
  });
  return cut;
}

function lastTurnRange(buf: Buffer): [number, number] | null {
  let latest: number | null = null;
  let lastEnd: number | null = null;
  let from = 0;
  eachLineBack(buf, buf.length, (start, end) => {
    const record = TURN_STARTS.some((needle) => buf.subarray(start, end).indexOf(needle) >= 0) ? JSON.parse(buf.toString("utf8", start, end)) : null;
    const turn = record && startsRootTurn(record) ? Date.parse(record.timestamp) : null;
    const at = turn ?? lineAt(buf, start, end);
    if (latest !== null && at !== null && at < latest) return (from = end + 1), true;
    if (turn !== null) {
      latest = Math.max(latest ?? turn, turn);
      lastEnd ??= Math.min(end + 1, buf.length);
    }
  });
  return lastEnd === null ? null : [from, lastEnd];
}

function stateRecords(file: string, root: boolean): any[] {
  const buf = readFileSync(file);
  const turn = root ? lastTurnRange(buf) : [0, 0];
  if (turn === null) return parseRecords(buf.toString("utf8"), new Set());
  const startsTurn = root ? startsRootTurn : startsSubagentTurn;
  let head = 0;
  for (let found = false; head < buf.length && !found; ) {
    let end = buf.indexOf(10, head);
    if (end < 0) end = buf.length;
    found = end > head && startsTurn(JSON.parse(buf.toString("utf8", head, end)));
    head = end + 1;
  }
  const ranges: [number, number][] = [];
  for (const [from, to] of [[0, head], turn, [lastCallStart(buf), buf.length]].sort((a, b) => a[0] - b[0])) {
    const prev = ranges.at(-1);
    if (prev && from <= prev[1]) prev[1] = Math.max(prev[1], to);
    else if (to > from) ranges.push([from, to]);
  }
  const seen = new Set<string>();
  const records: any[] = [];
  let done = 0;
  for (const [from, to] of ranges) {
    for (const [start, end] of openToolLines(buf, done, from)) records.push(...parseRecords(buf.toString("utf8", start, end), seen));
    records.push(...parseRecords(buf.toString("utf8", from, to), seen));
    done = to;
  }
  return records;
}

const SKILL_BODY = "Base directory for this skill:";

export function loadClaude(idOrPath: string, roots = claudeRoots(), { counts = false, lastTurn = false }: LoadOptions = {}): Session {
  const files = new Map(sessionFiles(idOrPath, roots));
  const [rootRel] = files.keys();
  const sessionId = basename(rootRel, ".jsonl");
  const session = emptySession("claude-code", sessionId);
  const threadFiles: { file: string; threadId: string }[] = [{ file: files.get(rootRel)!, threadId: sessionId }];
  session.threads.push({ id: sessionId, parentId: null, name: null, agentType: null, spawnedByToolCallId: null });

  for (const [rel, file] of files) {
    if (rel === rootRel || !rel.endsWith(".jsonl")) continue;
    const agentId = basename(rel, ".jsonl").replace(/^agent-/, "");
    const metaFile = files.get(rel.replace(/\.jsonl$/, ".meta.json"));
    const meta = metaFile ? JSON.parse(readFileSync(metaFile, "utf8")) : {};
    session.threads.push({
      id: agentId,
      parentId: sessionId,
      name: [meta.agentType, meta.description].filter(Boolean).join(": ") || null,
      agentType: meta.agentType || null,
      spawnedByToolCallId: meta.toolUseId ?? null,
    });
    threadFiles.push({ file, threadId: agentId });
  }
  const threadBySpawnCall = new Map(
    session.threads.filter((t) => t.spawnedByToolCallId).map((t) => [t.spawnedByToolCallId!, t.id]),
  );

  const recordsOf = (file: string, isSubagent: boolean) => (lastTurn ? stateRecords(file, !isSubagent) : readRecords(file));

  for (const { file, threadId } of threadFiles) {
    const isSubagent = threadId !== sessionId;
    let turn: Turn | null = null;
    let boundary: number | null = null;
    let pendingCommand: string | null = null;
    const calls = new Map<string, ModelCall>();
    const tools = new Map<string, ToolCall>();
    const replyBlocks = new Map<string, Map<number, string>>();
    let lastModel: string | null = null;

    for (const r of recordsOf(file, isSubagent)) {
      const at = r.timestamp ? Date.parse(r.timestamp) : null;
      if (!isSubagent && !session.startGit && at !== null) {
        session.startGit = { ...(typeof r.gitBranch === "string" ? { branch: r.gitBranch } : {}), at };
      }
      if (!isSubagent && typeof r.gitBranch === "string" && r.gitBranch && r.gitBranch !== "HEAD") {
        session.branches ??= [];
        if (!session.branches.includes(r.gitBranch)) session.branches.push(r.gitBranch);
      }
      if (r.type === "ai-title" && !session.title) session.title = r.aiTitle;
      if (r.type === "custom-title") session.title = r.customTitle;
      if (r.type === "cost-state" && !isSubagent) session.reportedCostUsd = r.totalCostUSD;
      if (r.cwd && !session.cwd) session.cwd = r.cwd;
      if (r.version && !session.harnessVersion) session.harnessVersion = r.version;
      if (at === null) continue;

      if (r.type === "system" && r.subtype === "compact_boundary") {
        const { trigger, preTokens, postTokens } = r.compactMetadata ?? {};
        if (typeof trigger === "string" && Number.isFinite(preTokens) && Number.isFinite(postTokens)) {
          session.modelCalls.push({
            id: r.uuid,
            threadId,
            turnId: turn?.id ?? null,
            provider: "anthropic",
            model: lastModel ?? "unknown",
            effort: null,
            startedAt: null,
            startInferred: false,
            endedAt: at,
            usage: { input: 0, cacheRead: preTokens, cacheWrite: 0, cacheWrite1h: 0, output: postTokens, reasoning: 0 },
            stopReason: null,
            purpose: "compaction",
            reportedCostUsd: null,
            compaction: { trigger, preTokens, postTokens, estimated: true },
          });
        }
        continue;
      }

      if (r.type === "user") {
        const content = r.message?.content;
        const prompt = promptOf(r);
        if (prompt !== null || (isSubagent && turn === null)) {
          if (!isSubagent) session.result = null;
          const text = prompt ?? (typeof content === "string" ? content : content.map((b: any) => b.text ?? "").join("\n"));
          if (turn && turn.endedAt === null) turn.endedAt = Math.max(turn.startedAt, boundary ?? turn.startedAt);
          turn = {
            id: isSubagent ? `${threadId}:${r.uuid}` : r.uuid,
            threadId,
            trigger: isSubagent ? "agent_message" : r.isCompactSummary ? "notification" : turnTriggerFromText(text),
            promptText: text.replace(/<\/?command-[a-z]+>/g, " ").trim(),
            startedAt: at,
            endedAt: null,
            outcome: "unknown",
          };
          session.turns.push(turn);
          pendingCommand = /<command-name>\/?([^<]+)<\/command-name>/.exec(text)?.[1] ?? null;
        } else if (r.isMeta && pendingCommand && turn) {
          const text = typeof content === "string" ? content : (content ?? []).map((b: any) => b.text ?? "").join("\n");
          if (text.startsWith(SKILL_BODY)) session.skills.push({ turnId: turn.id, threadId, skill: pendingCommand, mechanism: "command" });
          pendingCommand = null;
        } else if (Array.isArray(content)) {
          for (const b of content) {
            if (b.type === "tool_result") {
              const t = tools.get(b.tool_use_id);
              if (t) {
                t.endedAt = at;
                t.status = b.is_error ? "failed" : "ok";
                Object.assign(t, resultSize(b.content, counts));
              }
            } else if (b.type === "text" && String(b.text).startsWith(INTERRUPTED)) {
              session.incidents.push({ turnId: turn?.id ?? null, threadId, at, kind: "interrupted", detail: null });
              if (turn) {
                turn.outcome = "interrupted";
                turn.endedAt = at;
              }
            }
          }
        }
        boundary = at;
      } else if (r.type === "assistant") {
        const m = r.message;
        if (r.isApiErrorMessage || m.model === "<synthetic>") {
          session.incidents.push({
            turnId: turn?.id ?? null,
            threadId,
            at,
            kind: classifyApiError(String(r.error ?? "")) === "other" ? String(r.error ?? "other") : classifyApiError(String(r.error)),
            detail: r.error ?? null,
          });
          const q = r.quotaLimits;
          const window = { five_hour: 300, seven_day: 10080 }[String(q?.rateLimitType)];
          if (q?.status === "rejected" && window && q.resetsAt) {
            session.quotaReadings.push({ threadId, at, provider: "anthropic", plan: null, windowMinutes: window, usedPercent: 100, resetsAt: q.resetsAt * 1000 });
          }
          continue;
        }
        lastModel = m.model;
        if (!isSubagent) {
          const blocks = replyBlocks.get(m.id) ?? new Map<number, string>();
          for (const [index, block] of (m.content ?? []).entries()) {
            if (block.type === "text") blocks.set(r.apiBlockIndex ?? index, block.text ?? "");
          }
          replyBlocks.set(m.id, blocks);
          if (m.stop_reason === "end_turn") session.result = resultFromReply([...blocks.values()].join("\n"));
        }
        let call = calls.get(m.id);
        if (!call) {
          call = {
            id: m.id,
            threadId,
            turnId: turn?.id ?? null,
            provider: "anthropic",
            model: m.model,
            effort: r.effort ?? null,
            startedAt: boundary,
            startInferred: true,
            endedAt: at,
            usage: { input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0 },
            stopReason: null,
            purpose: "turn",
            reportedCostUsd: null,
          };
          calls.set(m.id, call);
          session.modelCalls.push(call);
        }
        const u = m.usage ?? {};
        call.endedAt = at;
        call.stopReason = m.stop_reason ?? call.stopReason;
        call.usage = {
          input: u.input_tokens ?? 0,
          cacheRead: u.cache_read_input_tokens ?? 0,
          cacheWrite: u.cache_creation_input_tokens ?? 0,
          cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          reasoning: u.output_tokens_details?.thinking_tokens ?? 0,
        };
        for (const b of m.content ?? []) {
          if (b.type !== "tool_use") continue;
          const command = b.name === "Bash" ? String(b.input?.command ?? "") : null;
          const tool: ToolCall = {
            id: b.id,
            threadId,
            turnId: turn?.id ?? null,
            name: b.name,
            category: toolCategory(b.name),
            shellCategory: command === null ? null : shellCategory(command),
            command,
            origin: "model",
            startedAt: at,
            endedAt: null,
            status: "unknown",
            spawnsThreadId: threadBySpawnCall.get(b.id) ?? null,
            ...toolTarget(b.input, command, b.name),
            ...UNKNOWN_SIZE,
          };
          tools.set(b.id, tool);
          session.toolCalls.push(tool);
          if (b.name === "Skill" && b.input?.skill) {
            session.skills.push({ turnId: turn?.id ?? null, threadId, skill: b.input.skill, mechanism: "tool" });
          }
          const skillFile = b.name === "Read" ? skillFromPath(String(b.input?.file_path ?? "")) : null;
          if (skillFile) session.skills.push({ turnId: turn?.id ?? null, threadId, skill: skillFile, mechanism: "file_read" });
        }
      } else if (r.type === "system" && r.subtype === "turn_duration") {
        const closed = session.turns.filter((t) => t.threadId === threadId && t.startedAt <= at).at(-1);
        if (closed) {
          closed.endedAt = at;
          if (closed.outcome === "unknown") closed.outcome = "completed";
        }
      }
    }
    if (turn && turn.endedAt === null) turn.endedAt = Math.max(turn.startedAt, boundary ?? turn.startedAt);
  }
  return session;
}
