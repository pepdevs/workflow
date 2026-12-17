import { spawnSync } from "node:child_process";
import { matchesGlob, resolve, basename, dirname } from "node:path";
import { TextDecoder } from "node:util";
import { createRequire } from "node:module";
import { repositoryEntries, type RepositoryEntry } from "../catalog.ts";
import { table, thousands } from "../commands/format.ts";

// The tokenizer's tables take most of the CLI's start-up, so only `wf repo` loads them.
let tokenizer: typeof import("gpt-tokenizer/encoding/o200k_base") | null = null;
const encode = (...args: Parameters<typeof import("gpt-tokenizer/encoding/o200k_base").encode>) =>
  (tokenizer ??= createRequire(import.meta.url)("gpt-tokenizer/encoding/o200k_base")).encode(...args);

export type Category = "code" | "test" | "test data" | "docs" | "instructions" | "data" | "config";
export type Measures = { files: number; lines: number; tokens: number; markdown: number };
export type FileMeasure = Measures & { path: string; category: Category; domain: string };
export type RepoReport = { root: string; commit: string; files: FileMeasure[]; categories: Record<Category, Measures>; folders: Map<string, Measures>; domains: Map<string, Measures>; gitMs: number; tokenMs: number; uniqueBlobs: number; bytes: number };
const CATEGORIES: Category[] = ["code", "test", "test data", "docs", "instructions", "data", "config"];
const OVERRIDE_ORDER: Category[] = ["test data", "test", "instructions", "docs", "data", "config", "code"];
const INSTRUCTION_FILES = new Set(["AGENTS.md", "CLAUDE.md", "SYSTEM.md", "CONTEXT.md", "POLICIES.md"]);
const LOCKFILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "Cargo.lock", "poetry.lock", "uv.lock", "go.sum", "Gemfile.lock", "composer.lock"]);
export const isLockfile = (path: string): boolean => LOCKFILES.has(basename(path));
const decoder = new TextDecoder("utf-8", { fatal: true });
const ordinaryText = { allowedSpecial: new Set<string>(), disallowedSpecial: new Set<string>() };
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const comparePaths = (a: string, b: string): number => {
  const left = a.split("/");
  const right = b.split("/");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = compare(left[i], right[i]);
    if (order) return order;
  }
  return left.length - right.length;
};
const gitEnv = { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined, GIT_PREFIX: undefined };
const empty = (): Measures => ({ files: 0, lines: 0, tokens: 0, markdown: 0 });
const add = (to: Measures, from: Measures): void => { to.files += from.files; to.lines += from.lines; to.tokens += from.tokens; to.markdown += from.markdown; };

function git(cwd: string, args: string[], input?: string): Buffer {
  const result = spawnSync("git", args, { cwd, input, env: gitEnv, maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`repo: ${result.error?.message || String(result.stderr).trim() || "Git read failed"}`);
  return result.stdout;
}

function glob(path: string, pattern: string): boolean {
  return matchesGlob(path, pattern) || (pattern.endsWith("/**") && path.startsWith(pattern.slice(0, -3) + "/"));
}

// Each folder that holds a SKILL.md is a skill folder.
export const skillFolders = (paths: Iterable<string>): Set<string> => new Set([...paths].filter((p) => basename(p) === "SKILL.md").map(dirname));

// The text agents are instructed by: the top-level agent documents, docs/runbooks/, every
// file of a skill folder, and .claude/ and .agents/.
function isInstructions(parts: string[], skills?: ReadonlySet<string>): boolean {
  if (parts.length === 1) return INSTRUCTION_FILES.has(parts[0]) || parts[0] === "SKILL.md";
  if (parts[0] === ".claude" || parts[0] === ".agents" || (parts[0] === "docs" && parts[1] === "runbooks") || parts.at(-1) === "SKILL.md") return true;
  for (let i = 1; i < parts.length; i++) if (skills?.has(parts.slice(0, i).join("/"))) return true;
  return false;
}

// A binary file (`text` false) is never instructions.
export function categoryOf(path: string, entry?: RepositoryEntry, skills?: ReadonlySet<string>, text = true): Category {
  for (const category of OVERRIDE_ORDER) if ((text || category !== "instructions") && entry?.categories?.[category]?.some((pattern) => glob(path, pattern))) return category;
  const parts = path.split("/");
  const name = parts.at(-1)!;
  const testAt = parts.findIndex((p) => p === "test" || p === "tests");
  if (testAt >= 0 && parts.slice(testAt + 1, -1).some((p) => ["fixtures", "fixture-variants", "golden"].includes(p))) return "test data";
  if (testAt >= 0 || /(?:\.test\.|_test\.|\.spec\.)/.test(name)) return "test";
  if (text && isInstructions(parts, skills)) return "instructions";
  if (name.endsWith(".md")) return "docs";
  if (parts[0] === "data") return "data";
  if (parts.length === 1 && (name.startsWith(".") || ["package.json", "tsconfig.json", "Cargo.toml", "pyproject.toml", "go.mod", "Makefile"].includes(name))) return "config";
  return "code";
}

export function measureRepository(directory: string, commit = "HEAD", selected?: ReadonlySet<Category>, blobCache = new Map<string, { lines: number; tokens: number; markdown: number }>()): RepoReport {
  const cwd = resolve(directory);
  const start = performance.now();
  const root = git(cwd, ["rev-parse", "--show-toplevel"]).toString().trim();
  const remote = spawnSync("git", ["remote", "get-url", "origin"], { cwd: root, env: gitEnv, encoding: "utf8" });
  const identity = remote.status === 0 ? /(?:github\.com[:/])([^/]+\/[^/.]+)(?:\.git)?\s*$/.exec(remote.stdout)?.[1] : undefined;
  const entry = identity ? repositoryEntries[identity] : undefined;
  // A tag peels to its commit; a tree, as a test passes, stays itself.
  const objectName = (name: string) => spawnSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", name], { cwd: root, env: gitEnv, encoding: "utf8" }).stdout?.trim() ?? "";
  const sha = objectName(`${commit}^{commit}`) || objectName(commit);
  if (!sha) throw new Error(`repo: not a valid object name: ${commit}`);
  const tree = git(root, ["ls-tree", "-rz", "--full-tree", sha]);
  const records = tree.toString().split("\0").filter(Boolean).flatMap((record) => {
    const match = /^(\d+) blob ([0-9a-f]+)\t(.+)$/s.exec(record);
    return match && (match[1] === "100644" || match[1] === "100755") ? [{ oid: match[2], path: match[3] }] : [];
  });
  const skills = skillFolders(records.map((r) => r.path));
  // A blob is read when its category is selected as text or as binary, since only its content tells which.
  const wanted = (path: string) => !selected || selected.has(categoryOf(path, entry, skills)) || selected.has(categoryOf(path, entry, skills, false));
  const oids = [...new Set(records.filter((r) => !LOCKFILES.has(basename(r.path)) && wanted(r.path) && !blobCache.has(r.oid)).map((r) => r.oid))];
  const batch = oids.length ? git(root, ["cat-file", "--batch"], oids.join("\n") + "\n") : Buffer.alloc(0);
  let offset = 0;
  const contents = new Map<string, Buffer>();
  for (const oid of oids) {
    const end = batch.indexOf(10, offset);
    if (end < 0) throw new Error("repo: incomplete Git batch response");
    const size = Number(batch.toString("utf8", offset, end).split(" ")[2]);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`repo: missing blob ${oid}`);
    contents.set(oid, batch.subarray(end + 1, end + 1 + size));
    offset = end + 2 + size;
  }
  const gitMs = performance.now() - start;
  const tokenStart = performance.now();
  const textMeasures = blobCache;
  const binary = new Set<string>();
  for (const [oid, buffer] of contents) {
    if (buffer.includes(0)) { binary.add(oid); continue; }
    let content: string;
    try { content = decoder.decode(buffer); } catch { binary.add(oid); continue; }
    const tokens = encode(content, ordinaryText).length;
    textMeasures.set(oid, { lines: content.split(/\r?\n/).filter((line) => line.trim().length > 0).length, tokens, markdown: [...content].length });
  }
  const tokenMs = performance.now() - tokenStart;
  const categories = Object.fromEntries(CATEGORIES.map((c) => [c, empty()])) as Record<Category, Measures>;
  const folders = new Map<string, Measures>();
  const domains = new Map<string, Measures>();
  const files = records.map(({ oid, path }) => {
    const category = categoryOf(path, entry, skills, !binary.has(oid));
    const domain = Object.entries(entry?.domains ?? {}).find(([, patterns]) => patterns.some((pattern) => glob(path, pattern)))?.[0] ?? (path.includes("/") ? path.split("/")[0] : ".");
    const measure = LOCKFILES.has(basename(path)) || (selected && !selected.has(category)) ? undefined : textMeasures.get(oid);
    const value: FileMeasure = { path, category, domain, files: 1, lines: measure?.lines ?? 0, tokens: measure?.tokens ?? 0, markdown: path.endsWith(".md") ? measure?.markdown ?? 0 : 0 };
    add(categories[category], value);
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (!folders.has(folder)) folders.set(folder, empty());
      add(folders.get(folder)!, value);
    }
    if (!domains.has(domain)) domains.set(domain, empty());
    add(domains.get(domain)!, value);
    return value;
  });
  return { root, commit: sha, files, categories, folders, domains, gitMs, tokenMs, uniqueBlobs: oids.length, bytes: [...contents.values()].reduce((n, b) => n + b.length, 0) };
}

const count = (n: number) => n.toLocaleString("en-US");

const totalOf = (report: RepoReport): Measures => {
  const total = empty();
  for (const category of CATEGORIES) add(total, report.categories[category]);
  return total;
};

// Raise when a field changes meaning or goes away; consumers check it before reading.
export const REPO_SCHEMA = 1;

// One JSON document: the tree read, and files, lines and tokens per category and in total.
export function repositoryJson(report: RepoReport): string {
  const counts = (m: Measures) => ({ files: m.files, lines: m.lines, tokens: m.tokens });
  const categories = Object.fromEntries(CATEGORIES.map((c) => [c, counts(report.categories[c])]));
  return JSON.stringify({ schema: REPO_SCHEMA, directory: report.root, commit: report.commit, categories, total: counts(totalOf(report)) }, null, 2);
}

export function formatRepository(report: RepoReport, depth = 2, largest = 10): string {
  const row = (name: string, m: Measures) => [name, count(m.files), thousands(m.lines), thousands(m.tokens), count(m.markdown)];
  const render = (rows: string[][]) => table(["name", "files", "lines", "tokens", "markdown"], rows, [1, 2, 3, 4]);
  const total = totalOf(report);
  const codeLines = report.categories.code.lines;
  const share = codeLines ? `${(100 * report.categories.test.lines / codeLines).toFixed(1)}%` : "n/a";
  const folders = [...report.folders].filter(([path]) => path.split("/").length <= depth).sort(([a], [b]) => comparePaths(a, b));
  const biggest = [...report.files].sort((a, b) => b.tokens - a.tokens || compare(a.path, b.path)).slice(0, largest);
  const domains = [...report.domains].sort(([a], [b]) => compare(a, b));
  const folderRow = ([path, measure]: [string, Measures]) => row(`${"  ".repeat(path.split("/").length - 1)}${basename(path)}/`, measure);
  return ["Repository size", "", "Categories", render([...CATEGORIES.map((c) => row(c, report.categories[c])), row("total", total)]), `test lines / code lines: ${share}`, "", "Domains", render(domains.map(([name, measure]) => row(name, measure))), "", `Folders (depth ${depth})`, render([row(".", total), ...folders.map(folderRow)]), "", "Largest files by tokens", render(biggest.map((file) => row(file.path, file)))].join("\n");
}
