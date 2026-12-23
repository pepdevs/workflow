import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ADAPTERS } from "../src/harnesses/index.ts";
import { run } from "../src/cli.ts";

const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };
const text = (value: string) => ({ type: "text", text: value });

test("Claude Code prompts sent as content blocks start turns", () => {
  const root = mkdtempSync("test/claude-blocks-");
  try {
    const id = "00000000-0000-4000-8000-000000000011";
    const user = (uuid: string, minute: number, content: string | object[], extra: object = {}) =>
      JSON.stringify({ parentUuid: null, type: "user", message: { role: "user", content }, sessionId: id, uuid, timestamp: `2002-02-14T10:${String(minute).padStart(2, "0")}:00.000Z`, ...extra });
    const reply = (uuid: string, minute: number, content: object[] = [text("Done.")]) =>
      JSON.stringify({ parentUuid: null, type: "assistant", message: { id: `m-${uuid}`, model: "claude-opus-5", role: "assistant", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content }, sessionId: id, uuid, timestamp: `2002-02-14T10:${String(minute).padStart(2, "0")}:30.000Z` });
    mkdirSync(join(root, "project"));
    writeFileSync(join(root, "project", `${id}.jsonl`), [
      user("u1", 0, "Add the chart."),
      reply("a1", 0),
      user("u2", 1, [text("<system-reminder>The date changed.</system-reminder>"), text("Make it blue.")]),
      reply("a2", 1, [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }]),
      user("r1", 2, [{ tool_use_id: "t1", type: "tool_result", content: "chart.ts" }]),
      user("s1", 3, [text("Base directory for this skill: /skills/charts")], { isMeta: true }),
      user("i1", 4, [text("[Request interrupted by user]")]),
      user("u3", 5, [image, text("Match this picture.")]),
      reply("a3", 5),
      user("u4", 6, [image]),
      reply("a4", 6),
    ].join("\n") + "\n");
    const session = ADAPTERS.claude.load(id, [root]);
    assert.deepEqual(session.turns.map((t) => [t.id, t.trigger, t.promptText, t.outcome]), [
      ["u1", "prompt", "Add the chart.", "unknown"],
      ["u2", "prompt", "Make it blue.", "interrupted"],
      ["u3", "prompt", "Match this picture.", "unknown"],
      ["u4", "prompt", "[Image]", "unknown"],
    ]);
    assert.deepEqual(session.modelCalls.map((c) => c.turnId), ["u1", "u2", "u3", "u4"]);
    const latest = ADAPTERS.claude.load(id, [root], { lastTurn: true });
    assert.deepEqual(latest.turns.map((t) => t.id), ["u1", "u4"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Codex compactions carry the context before and after, and an inherited one is left out", () => {
  const root = mkdtempSync("test/codex-compact-");
  try {
    const id = "00000000-0000-4000-8000-000000000012";
    const usage = (input: number, output: number) => ({ input_tokens: input, cached_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output });
    const line = (second: number, type: string, payload: object) => JSON.stringify({ timestamp: `2002-02-14T10:00:${String(second).padStart(2, "0")}.000Z`, ordinal: second, type, payload });
    const tokens = (second: number, last: object, total: number) => line(second, "event_msg", { type: "token_count", info: { last_token_usage: last, total_token_usage: { total_tokens: total }, model_context_window: 200000 } });
    const compacted = (second: number) => line(second, "compacted", { message: "", replacement_history: [], window_number: 1 });
    const started = Date.parse("2002-02-14T10:00:05.000Z") / 1000;
    const dir = join(root, "codex", "2002", "02", "14");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `rollout-2002-02-14T10-00-00-${id}.jsonl`), [
      line(0, "session_meta", { id, cwd: "/invented", timestamp: "2002-02-14T10:00:00.000Z", cli_version: "0.1.0" }),
      compacted(1),
      tokens(2, usage(59000, 100), 0),
      line(5, "event_msg", { type: "task_started", turn_id: "t1", started_at: started }),
      line(5, "turn_context", { turn_id: "t1", model: "gpt-5" }),
      line(10, "token_usage_record", { turn_id: "t1", response_id: "r1", usage: usage(90000, 1000) }),
      tokens(10, usage(90000, 1000), 91000),
      compacted(20),
      tokens(21, { ...usage(0, 0), total_tokens: 12000 }, 91000),
      line(30, "token_usage_record", { turn_id: "t1", response_id: "r2", usage: usage(13000, 200) }),
      line(31, "event_msg", { type: "task_complete", turn_id: "t1", completed_at: started + 26, last_agent_message: "Done." }),
    ].join("\n") + "\n");
    const session = ADAPTERS.codex.load(id, [join(root, "codex")]);
    const at = Date.parse("2002-02-14T10:00:20.000Z");
    assert.deepEqual(session.compactions, [{ threadId: id, turnId: "t1", startedAt: at, endedAt: at, trigger: "unknown", preTokens: 91000, postTokens: 12000 }]);
    assert.deepEqual(session.modelCalls.map((c) => c.id), ["r1", "r2"]);
    assert.match(String(run(["summary", "codex", id, "--root", root])), /1 compactions/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
