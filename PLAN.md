# eval2 — Phased Implementation Plan

> A TypeScript-first, trajectory-native evaluation library for AI Agents.

## Core Philosophy

AI agents are not pure `(input) => output` functions. They are **stochastic, multi-step trajectories** with tool calls, side effects, cost/latency budgets, and multi-turn conversations.

`eval2` is built around four principles:

1. **Trajectory-native**: Every agent execution produces an immutable, strongly-typed `Trace` (`output`, `steps`, `toolCalls`, `messages`, `artifacts`, `usage`, `durationMs`, `error`).
2. **Stochastic by default**: First-class `trials` with automatic `pass@k` (capability), `pass^k` (production reliability), score distributions, latency percentiles, and cost metrics.
3. **Execution separated from grading**: Persist traces so you can iterate on rubrics and graders without re-running expensive agent executions.
4. **Type-safe & composable DX**: Zero `any`, inferred tool argument/result types, composable deterministic and LLM graders, runtime-agnostic core with Bun-native speed.

---

## Core Vocabulary

| Keyword | Purpose |
| :--- | :--- |
| `defineAgent` | Wraps any agent (AI SDK, OpenAI, Anthropic, CLI, custom) into a runner that produces a typed `Trace`. |
| `scenario` | Defines a single agent test case (input/goal, optional environment lifecycle, tags, expected value, graders). |
| `suite` | Groups scenarios with shared configuration (`agent`, `trials`, `concurrency`, `timeoutMs`, `retries`, `budget`). |
| `trace` | Immutable execution record emitted by a trial (`output`, `steps`, `toolCalls`, `messages`, `usage`, `artifacts`). |
| `grade` | Composable graders returning `{ name, score: 0..1, pass, reason?, evidence?, metadata? }`. |
| `rubric` | Structured LLM-as-a-judge grader with weighted criteria, calibration, and content-addressed caching. |
| `sandbox` | Per-trial isolated environment (temp dir, git worktree, tool spies, VCR record/replay). |
| `simulate` | Persona-driven multi-turn user simulator with goal & stop conditions. |
| `matrix` | Variant grid for A/B testing models, prompts, and agent configurations. |

---

## Package Structure

```text
eval2/
├── src/
│   ├── index.ts              # Public SDK exports
│   ├── core/
│   │   ├── types.ts          # Core domain types (Trace, Step, ToolCall, Usage, GradeResult, etc.)
│   │   ├── agent.ts          # defineAgent()
│   │   ├── scenario.ts       # scenario()
│   │   ├── suite.ts          # suite()
│   │   ├── trace.ts          # TraceBuilder & TraceQuery helpers
│   │   ├── stats.ts          # pass@k, pass^k, percentiles, mean/stddev, totals
│   │   └── runner.ts         # Parallel trial runner, concurrency, timeout, retries, AbortSignal
│   ├── graders/
│   │   ├── deterministic.ts  # toolCalled, noToolCalled, toolSequence, budget, schema, contains, matches, assert, custom
│   │   ├── combinators.ts    # all, any, weighted, gate, invert
│   │   ├── rubric.ts         # [Phase 3] LLM-as-a-judge rubric grader + cache
│   │   └── pairwise.ts       # [Phase 3] Position-swapped A/B judge
│   ├── store/
│   │   └── sqlite.ts         # [Phase 2] Local .eval2/eval2.db trace & run storage
│   ├── simulate/
│   │   └── user.ts           # [Phase 3] Multi-turn user simulation loop
│   ├── sandbox/
│   │   ├── fs.ts             # [Phase 4] tempDir, gitWorktree, diff helpers
│   │   └── vcr.ts            # [Phase 4] Tool/HTTP record & replay
│   ├── adapters/
│   │   ├── ai-sdk.ts         # [Phase 4] Vercel AI SDK adapter
│   │   ├── openai.ts         # [Phase 4] OpenAI / Responses API adapter
│   │   ├── anthropic.ts      # [Phase 4] Anthropic SDK adapter
│   │   └── cli.ts            # [Phase 4] Subprocess / CLI agent adapter
│   ├── reporters/
│   │   ├── terminal.ts       # Clean ANSI terminal reporter with progress, pass@k/pass^k, failure details
│   │   ├── json.ts           # Structured JSON report
│   │   └── markdown.ts       # [Phase 2] GitHub PR regression summary table
│   └── cli/
│       └── main.ts           # `eval2 run` (+ `grade`, `diff`, `view`, `watch` in later phases)
├── examples/
│   └── support-agent.eval.ts # End-to-end runnable example suite
└── tests/
```

---

## Phased Roadmap

### Phase 1 — Core SDK, Graders, Runner & Reporter (Current)
**Goal**: Ship a complete, rock-solid, zero-dependency core SDK and runner that feels joyful to write evals in.

- [x] Core TypeScript domain types (`ToolMap`, `ToolCall`, `Step`, `Message`, `Usage`, `Trace`, `GradeResult`, `TrialResult`, `ScenarioReport`, `SuiteReport`)
- [x] `defineAgent` with typed tool map, `TraceEmitter` (`step`, `toolCall`, `message`, `usage`, `artifact`), and clean return ergonomics
- [x] `scenario` & `suite` declarative API with full generic type inference (`Input`, `Output`, `Tools`, `Env`, `Expected`)
- [x] `Trace` query ergonomics (`trace.tools.called(...)`, `trace.tools.all(...)`, `trace.tools.names()`, `trace.tools.count(...)`)
- [x] Deterministic grader library (`grade.*`):
  - `toolCalled`, `noToolCalled`, `toolSequence`, `toolCount`
  - `budget` (`maxSteps`, `maxDurationMs`, `maxTokens`, `maxCostUsd`, `maxToolCalls`)
  - `contains`, `matches`, `exact`, `schema` (Standard Schema / Zod / custom validator compatible)
  - `assert`, `custom`
  - Combinators: `grade.all`, `grade.any`, `grade.weighted`, `grade.gate`, `grade.not`
- [x] Trial execution engine (`runSuite`):
  - Configurable `trials`, `concurrency`, `timeoutMs`, `retries`, `failFast`, `filter` (by name/tag), `signal` (`AbortSignal`)
  - Per-trial `env.setup()` / `env.teardown()` lifecycle (always runs teardown in `finally`)
  - Lifecycle callbacks (`onTrialStart`, `onTrialEnd`, `onScenarioEnd`) for streaming progress
  - Staged grading (deterministic/gate graders run before expensive graders)
- [x] Statistics engine: exact unbiased `pass@k`, `pass^k`, pass rate, mean/min/max score, p50/p95 latency, total/mean tokens & USD cost, flakiness detection
- [x] Reporters: crisp ANSI terminal reporter + JSON reporter
- [x] Minimal CLI (`eval2 run [files...]`) that discovers `*.eval.ts` suites, runs them, and exits non-zero on failure
- [x] Example suite & full test suite (`bun test` + `tsc --noEmit`)

### Phase 2 — Trace Persistence, Re-grading, Diffing & Variants
**Goal**: Make iterating on evals fast and enable CI regression gating.

- [ ] SQLite trace store (`.eval2/eval2.db` via `bun:sqlite`) recording runs, trials, traces, and grade results
- [ ] `eval2 grade --last` — re-run graders against persisted traces without invoking the agent
- [ ] `eval2 diff <runA> <runB>` — score deltas, flips (`pass -> fail`, `fail -> pass`), latency/cost regressions
- [ ] `matrix(...)` variants for comparing models, system prompts, and agent configs side-by-side
- [ ] GitHub PR markdown reporter + baseline threshold gating (`--fail-on-regression`)

### Phase 3 — LLM Judges & Multi-Turn User Simulation
**Goal**: Support semantic grading and realistic multi-turn conversations cleanly.

- [ ] Provider-agnostic `JudgeModel` interface (`generateObject` / `generateText`) + built-in OpenAI/Anthropic/AI SDK bridges
- [ ] `rubric(...)` grader with weighted criteria, chain-of-thought justification, evidence extraction, and threshold
- [ ] Content-addressed judge cache keyed on `(traceHash, rubricHash, judgeModel)`
- [ ] `pairwise(...)` A/B judge with automatic position-swap debiasing
- [ ] `simulate(...)` multi-turn persona user simulator with stop conditions and turn-level trace recording

### Phase 4 — Sandboxes, Framework Adapters & Trace Viewer
**Goal**: Production-grade isolation for coding/tool agents and rich visual debugging.

- [ ] `sandbox.tempDir()` and `sandbox.gitWorktree()` with `diff()`, `readFile()`, `exec()` helpers
- [ ] `sandbox.mockTools()` spies & VCR record/replay for deterministic offline CI runs
- [ ] First-class agent adapters: Vercel AI SDK (`ai`), OpenAI SDK, Anthropic SDK, MCP, CLI subprocess agents
- [ ] `eval2 view` — lightweight local web trace viewer (timeline of steps, tool I/O diffs, grader rationales, run comparisons)
- [ ] `eval2 watch` — watch mode re-running affected scenarios on edit
