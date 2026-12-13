#!/usr/bin/env bun
import { readdir, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runSuite } from "../core/runner.ts";
import { isSuite } from "../core/suite.ts";
import type { RunOptions, Suite } from "../core/types.ts";
import { formatJsonReport } from "../reporters/json.ts";
import { formatTerminalReport } from "../reporters/terminal.ts";

interface CliArgs {
  command: string;
  targets: string[];
  filter?: string;
  tags: string[];
  trials?: number;
  concurrency?: number;
  timeoutMs?: number;
  retries?: number;
  failFast: boolean;
  json: boolean;
  verbose: boolean;
  help: boolean;
}

function printHelp(): void {
  console.log(`
eval2 — Trajectory-native AI Agent evaluation CLI

Usage:
  eval2 run [files-or-dirs...] [options]

Options:
  -f, --filter <pattern>     Filter scenarios by substring
  -t, --tag <tag>            Filter scenarios by tag (repeatable)
      --trials <n>           Override trials per scenario
  -c, --concurrency <n>      Override max concurrent trials
      --timeout <ms>         Override per-trial timeout (ms)
      --retries <n>          Override runtime retry count
      --fail-fast            Stop scheduling new trials after first failure
      --json                 Output structured JSON report
  -v, --verbose              Show details for passing trials as well
  -h, --help                 Show this help message

Examples:
  eval2 run
  eval2 run examples/support-agent.eval.ts --trials 5
  eval2 run --tag billing --verbose
`.trim());
}

function parsePositiveInt(flag: string, raw: string | undefined): number {
  const n = Number(raw);
  if (!raw || !Number.isInteger(n) || n < 0) {
    throw new Error(`Invalid value for ${flag}: expected non-negative integer, got '${raw ?? ""}'`);
  }
  return n;
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = {
    command: "run",
    targets: [],
    tags: [],
    failFast: false,
    json: false,
    verbose: false,
    help: false,
  };

  let i = 0;
  const first = argv[0];
  if (first && !first.startsWith("-") && (first === "run" || first === "help")) {
    args.command = first;
    i = 1;
  }

  for (; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "-h":
      case "--help":
        args.help = true;
        break;
      case "-f":
      case "--filter":
        args.filter = argv[++i];
        break;
      case "-t":
      case "--tag": {
        const tag = argv[++i];
        if (tag) args.tags.push(tag);
        break;
      }
      case "--trials":
        args.trials = Math.max(1, parsePositiveInt("--trials", argv[++i]));
        break;
      case "-c":
      case "--concurrency":
        args.concurrency = Math.max(1, parsePositiveInt("--concurrency", argv[++i]));
        break;
      case "--timeout":
        args.timeoutMs = Math.max(1, parsePositiveInt("--timeout", argv[++i]));
        break;
      case "--retries":
        args.retries = parsePositiveInt("--retries", argv[++i]);
        break;
      case "--fail-fast":
        args.failFast = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "-v":
      case "--verbose":
        args.verbose = true;
        break;
      default:
        if (arg.startsWith("-")) {
          throw new Error(`Unknown option: ${arg}`);
        }
        args.targets.push(arg);
    }
  }

  return args;
}

const EVAL_FILE_RE = /\.eval\.(ts|tsx|mts|js|mjs)$/;
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "out", ".eval2"]);

async function collectEvalFiles(dir: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectEvalFiles(fullPath, out);
    } else if (entry.isFile() && EVAL_FILE_RE.test(entry.name)) {
      out.push(fullPath);
    }
  }
}

async function discoverFiles(targets: readonly string[], cwd: string): Promise<string[]> {
  const files: string[] = [];
  const roots = targets.length > 0 ? targets : [cwd];

  for (const target of roots) {
    const abs = resolve(cwd, target);
    const info = await stat(abs);
    if (info.isDirectory()) {
      await collectEvalFiles(abs, files);
    } else if (info.isFile()) {
      const ext = extname(abs);
      if (![".ts", ".tsx", ".mts", ".js", ".mjs"].includes(ext)) {
        throw new Error(`Unsupported eval file extension: ${abs}`);
      }
      files.push(abs);
    }
  }

  return files.sort();
}

async function loadSuitesFromFile(filePath: string): Promise<Suite<any, any, any, any>[]> {
  const mod = (await import(pathToFileURL(filePath).href)) as Record<string, unknown>;
  const found: Suite<any, any, any, any>[] = [];
  const seen = new Set<unknown>();

  for (const value of Object.values(mod)) {
    if (isSuite(value) && !seen.has(value)) {
      seen.add(value);
      found.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (isSuite(item) && !seen.has(item)) {
          seen.add(item);
          found.push(item);
        }
      }
    }
  }

  return found;
}

export interface CliIO {
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

export async function runCli(
  argv: readonly string[],
  cwd = process.cwd(),
  io: CliIO = {},
): Promise<number> {
  const writeOut = io.stdout ?? ((line: string) => console.log(line));
  const writeErr = io.stderr ?? ((line: string) => console.error(line));

  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    writeErr(`eval2: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }

  if (args.help || args.command === "help") {
    printHelp();
    return 0;
  }

  const files = await discoverFiles(args.targets, cwd);
  if (files.length === 0) {
    writeErr("eval2: No *.eval.ts files found.");
    return 1;
  }

  const runOptions: RunOptions = {
    ...(args.filter !== undefined ? { filter: args.filter } : {}),
    ...(args.tags.length > 0 ? { tags: args.tags } : {}),
    ...(args.trials !== undefined ? { trials: args.trials } : {}),
    ...(args.concurrency !== undefined ? { concurrency: args.concurrency } : {}),
    ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
    ...(args.retries !== undefined ? { retries: args.retries } : {}),
    failFast: args.failFast,
  };

  let allPassed = true;
  const reports = [];

  for (const file of files) {
    const suites = await loadSuitesFromFile(file);
    for (const targetSuite of suites) {
      const report = await runSuite(targetSuite, runOptions);
      reports.push(report);
      if (!report.pass) allPassed = false;
      if (!args.json) {
        writeOut(formatTerminalReport(report, { verbose: args.verbose }));
      }
    }
  }

  if (args.json) {
    if (reports.length === 1) {
      writeOut(formatJsonReport(reports[0]!));
    } else {
      writeOut(
        `[\n${reports.map((r) => formatJsonReport(r)).join(",\n")}\n]`,
      );
    }
  }

  return allPassed ? 0 : 1;
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}
