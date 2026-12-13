/**
 * Core domain types for eval2 — a trajectory-native AI Agent evaluation SDK.
 */

// ---------------------------------------------------------------------------
// Tool & Trajectory Types
// ---------------------------------------------------------------------------

export interface ToolSpec<TArgs = unknown, TResult = unknown> {
  readonly args: TArgs;
  readonly result: TResult;
}

export type ToolMap = Record<string, ToolSpec>;

export type DefaultToolMap = Record<string, ToolSpec<unknown, unknown>>;

export type ToolName<TTools extends ToolMap> = Extract<keyof TTools, string>;

export type ToolArgs<
  TTools extends ToolMap,
  TName extends ToolName<TTools>,
> = TTools[TName]["args"];

export type ToolResult<
  TTools extends ToolMap,
  TName extends ToolName<TTools>,
> = TTools[TName]["result"];

export interface ToolCall<
  TTools extends ToolMap = DefaultToolMap,
  TName extends ToolName<TTools> = ToolName<TTools>,
> {
  readonly id: string;
  readonly name: TName;
  readonly args: ToolArgs<TTools, TName>;
  readonly result?: ToolResult<TTools, TName>;
  readonly error?: string;
  readonly durationMs?: number;
  readonly timestamp: number;
  readonly stepIndex?: number;
}

export type AnyToolCall<TTools extends ToolMap = DefaultToolMap> = {
  [K in ToolName<TTools>]: ToolCall<TTools, K>;
}[ToolName<TTools>];

export type MessageRole = "system" | "user" | "assistant" | "tool";

export interface Message {
  readonly role: MessageRole;
  readonly content: string;
  readonly name?: string;
  readonly toolCallId?: string;
  readonly timestamp: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cachedTokens?: number;
  readonly costUsd?: number;
}

export interface UsageInput {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly cachedTokens?: number;
  readonly costUsd?: number;
}

export type StepKind = "llm" | "tool" | "thought" | "observation" | "custom";

export interface Step<TTools extends ToolMap = DefaultToolMap> {
  readonly index: number;
  readonly kind: StepKind;
  readonly label?: string;
  readonly content?: string;
  readonly toolCalls?: readonly AnyToolCall<TTools>[];
  readonly usage?: Usage;
  readonly durationMs?: number;
  readonly timestamp: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface TraceError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly code?: string;
}

export type TraceStatus = "ok" | "error" | "timeout" | "aborted";

export type SequenceMode = "subsequence" | "exact" | "contiguous";

export interface TraceToolQuery<TTools extends ToolMap = DefaultToolMap> {
  /** Returns true if a tool with `name` was called (optionally matching `predicate`). */
  called<K extends ToolName<TTools>>(
    name: K,
    predicate?: (call: ToolCall<TTools, K>) => boolean,
  ): boolean;
  /** Returns all calls, or all calls to a specific tool `name` with narrowed types. */
  all(): readonly AnyToolCall<TTools>[];
  all<K extends ToolName<TTools>>(name: K): readonly ToolCall<TTools, K>[];
  /** Returns the first call to `name`, if any. */
  first<K extends ToolName<TTools>>(name: K): ToolCall<TTools, K> | undefined;
  /** Returns the last call to `name`, if any. */
  last<K extends ToolName<TTools>>(name: K): ToolCall<TTools, K> | undefined;
  /** Returns the total tool call count, or count for a specific tool `name`. */
  count(name?: ToolName<TTools>): number;
  /** Chronological list of invoked tool names. */
  names(): readonly ToolName<TTools>[];
  /** Checks whether tool calls match an expected ordered sequence. */
  orderMatches(
    sequence: readonly ToolName<TTools>[],
    mode?: SequenceMode,
  ): boolean;
}

export interface Trace<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
> {
  readonly id: string;
  readonly input: unknown;
  readonly output: TOutput | undefined;
  readonly status: TraceStatus;
  readonly error?: TraceError;
  readonly steps: readonly Step<TTools>[];
  readonly toolCalls: readonly AnyToolCall<TTools>[];
  readonly messages: readonly Message[];
  readonly artifacts: Readonly<Record<string, unknown>>;
  readonly usage: Usage;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly tools: TraceToolQuery<TTools>;
}

// ---------------------------------------------------------------------------
// Trace Emitter (passed into Agent.run)
// ---------------------------------------------------------------------------

export interface StepInput<TTools extends ToolMap = DefaultToolMap> {
  readonly kind?: StepKind;
  readonly label?: string;
  readonly content?: string;
  readonly toolCalls?: readonly AnyToolCall<TTools>[];
  readonly usage?: UsageInput;
  readonly durationMs?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ToolCallInput<
  TTools extends ToolMap,
  TName extends ToolName<TTools>,
> {
  readonly id?: string;
  readonly args: ToolArgs<TTools, TName>;
  readonly result?: ToolResult<TTools, TName>;
  readonly error?: string;
  readonly durationMs?: number;
  readonly stepIndex?: number;
}

export interface TraceEmitter<TTools extends ToolMap = DefaultToolMap> {
  step(input: StepInput<TTools>): Step<TTools>;
  toolCall<K extends ToolName<TTools>>(
    name: K,
    input: ToolCallInput<TTools, K>,
  ): ToolCall<TTools, K>;
  message(
    role: MessageRole,
    content: string,
    extra?: { name?: string; toolCallId?: string; metadata?: Record<string, unknown> },
  ): Message;
  usage(delta: UsageInput): void;
  artifact(key: string, value: unknown): void;
  meta(key: string, value: unknown): void;
}

// ---------------------------------------------------------------------------
// Agent Types
// ---------------------------------------------------------------------------

export interface AgentContext<
  TInput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
> {
  readonly input: TInput;
  readonly env: TEnv;
  readonly trial: number;
  readonly scenarioName: string;
  readonly signal: AbortSignal;
  readonly emit: TraceEmitter<TTools>;
}

export interface AgentRunResult<TOutput = unknown> {
  readonly output: TOutput;
  readonly usage?: UsageInput;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface AgentDefinition<
  TInput = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
> {
  readonly name: string;
  readonly description?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly run: (
    ctx: AgentContext<TInput, TTools, TEnv>,
  ) => Promise<AgentRunResult<TOutput> | TOutput> | AgentRunResult<TOutput> | TOutput;
}

export interface Agent<
  TInput = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
> extends AgentDefinition<TInput, TOutput, TTools, TEnv> {
  readonly _brand: "eval2.Agent";
  readonly _types?: {
    readonly input: TInput;
    readonly output: TOutput;
    readonly tools: TTools;
    readonly env: TEnv;
  };
}

// ---------------------------------------------------------------------------
// Environment / Sandbox Lifecycle
// ---------------------------------------------------------------------------

export interface ScenarioEnvContext {
  readonly scenarioName: string;
  readonly trial: number;
  readonly signal: AbortSignal;
}

export interface ScenarioEnv<TEnv = unknown> {
  readonly setup: (ctx: ScenarioEnvContext) => Promise<TEnv> | TEnv;
  readonly teardown?: (env: TEnv, ctx: ScenarioEnvContext) => Promise<void> | void;
}

// ---------------------------------------------------------------------------
// Grader Types
// ---------------------------------------------------------------------------

export type GraderKind = "deterministic" | "llm" | "custom";

export type GraderStage = "gate" | "score";

export interface GradeContext<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
> {
  readonly trace: Trace<TOutput, TTools>;
  readonly output: TOutput | undefined;
  readonly input: unknown;
  readonly expected: TExpected;
  readonly env: TEnv;
  readonly scenarioName: string;
  readonly trial: number;
  readonly signal: AbortSignal;
}

export interface GradeOutput {
  readonly score: number;
  readonly pass: boolean;
  readonly reason?: string;
  readonly evidence?: readonly string[];
  readonly children?: readonly GradeResult[];
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly skipped?: boolean;
}

export interface GradeResult extends GradeOutput {
  readonly name: string;
  readonly durationMs: number;
}

export interface Grader<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
> {
  readonly name: string;
  readonly kind: GraderKind;
  readonly stage: GraderStage;
  readonly weight: number;
  readonly evaluate: (
    ctx: GradeContext<TOutput, TTools, TEnv, TExpected>,
  ) => Promise<GradeOutput> | GradeOutput;
}

// ---------------------------------------------------------------------------
// Scenario & Suite Types
// ---------------------------------------------------------------------------

export interface ScenarioConfig<
  TInput = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = undefined,
  TExpected = unknown,
> {
  readonly input: TInput;
  readonly expected?: TExpected;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly trials?: number;
  readonly timeoutMs?: number;
  readonly retries?: number;
  readonly skip?: boolean;
  readonly only?: boolean;
  readonly env?: ScenarioEnv<TEnv>;
  readonly grades: readonly Grader<TOutput, TTools, TEnv, TExpected>[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface Scenario<
  TInput = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = undefined,
  TExpected = unknown,
> extends ScenarioConfig<TInput, TOutput, TTools, TEnv, TExpected> {
  readonly _brand: "eval2.Scenario";
  readonly name: string;
}

export interface SuiteBudget {
  readonly maxCostUsd?: number;
  readonly maxDurationMs?: number;
}

export interface SuiteConfig<
  TInput = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
> {
  readonly agent: Agent<TInput, TOutput, TTools, TEnv>;
  readonly description?: string;
  readonly trials?: number;
  readonly concurrency?: number;
  readonly timeoutMs?: number;
  readonly retries?: number;
  readonly failFast?: boolean;
  readonly passThreshold?: number;
  readonly budget?: SuiteBudget;
  readonly env?: ScenarioEnv<NoInfer<TEnv>>;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly scenarios:
    | readonly Scenario<NoInfer<TInput>, any, any, any, any>[]
    | ((
        helpers: SuiteBuilderHelpers<
          NoInfer<TInput>,
          NoInfer<TOutput>,
          NoInfer<TTools>,
          NoInfer<TEnv>
        >,
      ) => readonly Scenario<NoInfer<TInput>, NoInfer<TOutput>, NoInfer<TTools>, any, any>[]);
}

export interface SuiteBuilderHelpers<
  TInput,
  TOutput,
  TTools extends ToolMap,
  TEnv,
> {
  readonly scenario: <TScenarioEnv = TEnv, TExpected = unknown>(
    name: string,
    config: ScenarioConfig<TInput, TOutput, TTools, TScenarioEnv, TExpected>,
  ) => Scenario<TInput, TOutput, TTools, TScenarioEnv, TExpected>;
  readonly grade: TypedGradeFactory<TOutput, TTools>;
}

export interface Suite<
  TInput = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
> {
  readonly _brand: "eval2.Suite";
  readonly name: string;
  readonly description?: string;
  readonly agent: Agent<TInput, TOutput, TTools, TEnv>;
  readonly trials: number;
  readonly concurrency: number;
  readonly timeoutMs: number;
  readonly retries: number;
  readonly failFast: boolean;
  readonly passThreshold: number;
  readonly budget?: SuiteBudget;
  readonly env?: ScenarioEnv<TEnv>;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly scenarios: readonly Scenario<TInput, TOutput, TTools, any, any>[];
}

// Forward-declared shape for typed grade factory bound to a suite's TOutput & TTools.
export interface TypedGradeFactory<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
> {
  toolCalled<K extends ToolName<TTools>>(
    name: K,
    options?: ToolCalledOptions<TTools, K>,
  ): Grader<TOutput, TTools, any, any>;
  noToolCalled<K extends ToolName<TTools>>(
    name: K,
    options?: NoToolCalledOptions<TTools, K>,
  ): Grader<TOutput, TTools, any, any>;
  toolSequence(
    sequence: readonly ToolName<TTools>[],
    options?: ToolSequenceOptions,
  ): Grader<TOutput, TTools, any, any>;
  toolCount(
    options: ToolCountOptions<TTools>,
  ): Grader<TOutput, TTools, any, any>;
  budget(options: BudgetOptions): Grader<TOutput, TTools, any, any>;
  contains(
    needle: string | readonly string[],
    options?: TextMatchOptions,
  ): Grader<TOutput, TTools, any, any>;
  matches(
    pattern: RegExp,
    options?: { name?: string },
  ): Grader<TOutput, TTools, any, any>;
  exact(
    expected?: unknown,
    options?: { name?: string },
  ): Grader<TOutput, TTools, any, any>;
  schema<TValid = unknown>(
    validator: SchemaValidator<TValid>,
    options?: { name?: string },
  ): Grader<TOutput, TTools, any, any>;
  assert<TEnv = unknown, TExpected = unknown>(
    name: string,
    predicate: (ctx: GradeContext<TOutput, TTools, TEnv, TExpected>) => boolean | Promise<boolean>,
    options?: { reason?: string },
  ): Grader<TOutput, TTools, TEnv, TExpected>;
  custom<TEnv = unknown, TExpected = unknown>(
    name: string,
    fn: (ctx: GradeContext<TOutput, TTools, TEnv, TExpected>) => GradeOutput | Promise<GradeOutput>,
    options?: { kind?: GraderKind; stage?: GraderStage; weight?: number },
  ): Grader<TOutput, TTools, TEnv, TExpected>;
  all<TEnv = unknown, TExpected = unknown>(
    graders: readonly Grader<TOutput, TTools, TEnv, TExpected>[],
    options?: { name?: string },
  ): Grader<TOutput, TTools, TEnv, TExpected>;
  any<TEnv = unknown, TExpected = unknown>(
    graders: readonly Grader<TOutput, TTools, TEnv, TExpected>[],
    options?: { name?: string },
  ): Grader<TOutput, TTools, TEnv, TExpected>;
  weighted<TEnv = unknown, TExpected = unknown>(
    items: readonly WeightedGraderItem<TOutput, TTools, TEnv, TExpected>[],
    options?: { name?: string; threshold?: number },
  ): Grader<TOutput, TTools, TEnv, TExpected>;
  gate<TEnv = unknown, TExpected = unknown>(
    grader: Grader<TOutput, TTools, TEnv, TExpected>,
  ): Grader<TOutput, TTools, TEnv, TExpected>;
  not<TEnv = unknown, TExpected = unknown>(
    grader: Grader<TOutput, TTools, TEnv, TExpected>,
    options?: { name?: string },
  ): Grader<TOutput, TTools, TEnv, TExpected>;
}

export interface ToolCalledOptions<
  TTools extends ToolMap,
  K extends ToolName<TTools>,
> {
  readonly name?: string;
  /** Partial deep match against the tool call arguments. */
  readonly args?: Partial<ToolArgs<TTools, K>> | Record<string, unknown>;
  /** Custom predicate against the narrowed tool call args and full call record. */
  readonly where?: (args: ToolArgs<TTools, K>, call: ToolCall<TTools, K>) => boolean;
  /** Require that `name` was called at least once *after* a call to `after`. */
  readonly after?: ToolName<TTools>;
  /** Require that `name` was called at least once *before* a call to `before`. */
  readonly before?: ToolName<TTools>;
  /** Require an exact or minimum number of matching calls. */
  readonly times?: number;
  readonly minTimes?: number;
  readonly maxTimes?: number;
}

export interface NoToolCalledOptions<
  TTools extends ToolMap,
  K extends ToolName<TTools>,
> {
  readonly name?: string;
  readonly args?: Partial<ToolArgs<TTools, K>> | Record<string, unknown>;
  readonly where?: (args: ToolArgs<TTools, K>, call: ToolCall<TTools, K>) => boolean;
}

export interface ToolSequenceOptions {
  readonly name?: string;
  readonly mode?: SequenceMode;
}

export interface ToolCountOptions<TTools extends ToolMap = DefaultToolMap> {
  readonly name?: string;
  readonly tool?: ToolName<TTools>;
  readonly min?: number;
  readonly max?: number;
  readonly exact?: number;
}

export interface BudgetOptions {
  readonly name?: string;
  readonly maxSteps?: number;
  readonly maxToolCalls?: number;
  readonly maxDurationMs?: number;
  readonly maxInputTokens?: number;
  readonly maxOutputTokens?: number;
  readonly maxTokens?: number;
  readonly maxCostUsd?: number;
}

export interface TextMatchOptions {
  readonly name?: string;
  readonly caseSensitive?: boolean;
  /** When passing an array of needles, require `"all"` (default) or `"any"`. */
  readonly mode?: "all" | "any";
}

/**
 * Supports:
 * - Standard Schema v1 (`~standard.validate`) — Zod v3.24+/v4, Valibot, ArkType
 * - Classic Zod (`safeParse`)
 * - Plain predicate/validator functions
 */
export type SchemaValidator<TValid = unknown> =
  | {
      readonly "~standard": {
        readonly validate: (
          value: unknown,
        ) =>
          | { readonly value: TValid; readonly issues?: undefined }
          | { readonly issues: ReadonlyArray<{ readonly message: string }> }
          | Promise<
              | { readonly value: TValid; readonly issues?: undefined }
              | { readonly issues: ReadonlyArray<{ readonly message: string }> }
            >;
      };
    }
  | {
      readonly safeParse: (
        value: unknown,
      ) =>
        | { readonly success: true; readonly data: TValid }
        | { readonly success: false; readonly error: { readonly message?: string; readonly issues?: ReadonlyArray<{ readonly message: string }> } };
    }
  | ((value: unknown) => boolean | { readonly ok: boolean; readonly reason?: string });

export interface WeightedGraderItem<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
> {
  readonly grader: Grader<TOutput, TTools, TEnv, TExpected>;
  readonly weight: number;
}

// ---------------------------------------------------------------------------
// Execution Results & Reports
// ---------------------------------------------------------------------------

export interface TrialResult<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
> {
  readonly scenarioName: string;
  readonly trial: number;
  readonly attempts: number;
  readonly trace: Trace<TOutput, TTools>;
  readonly grades: readonly GradeResult[];
  readonly score: number;
  readonly pass: boolean;
  readonly gatedOut: boolean;
}

export interface ScenarioStats {
  readonly trials: number;
  readonly passed: number;
  readonly failed: number;
  readonly passRate: number;
  /** Unbiased pass@k where k = trials (probability at least 1 of k succeeds). */
  readonly passAtK: number;
  /** Unbiased pass^k where k = trials (probability all k consecutive succeed). */
  readonly passPowK: number;
  readonly flaky: boolean;
  readonly meanScore: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly stdDevScore: number;
  readonly meanDurationMs: number;
  readonly p50DurationMs: number;
  readonly p95DurationMs: number;
  readonly totalTokens: number;
  readonly meanTokens: number;
  readonly totalCostUsd: number;
  readonly meanCostUsd: number;
}

export interface ScenarioReport<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
> {
  readonly name: string;
  readonly description?: string;
  readonly tags: readonly string[];
  readonly skipped: boolean;
  readonly trials: readonly TrialResult<TOutput, TTools>[];
  readonly stats: ScenarioStats;
  readonly pass: boolean;
}

export interface SuiteSummary {
  readonly totalScenarios: number;
  readonly passedScenarios: number;
  readonly failedScenarios: number;
  readonly skippedScenarios: number;
  readonly flakyScenarios: number;
  readonly totalTrials: number;
  readonly passedTrials: number;
  readonly failedTrials: number;
  readonly overallPassRate: number;
  readonly meanScore: number;
  readonly meanPassAtK: number;
  readonly meanPassPowK: number;
  readonly totalDurationMs: number;
  readonly totalTokens: number;
  readonly totalCostUsd: number;
}

export interface SuiteReport<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
> {
  readonly runId: string;
  readonly suiteName: string;
  readonly agentName: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly pass: boolean;
  readonly budgetExceeded?: string;
  readonly scenarios: readonly ScenarioReport<TOutput, TTools>[];
  readonly summary: SuiteSummary;
}

export interface RunOptions {
  /** Filter scenarios by substring or RegExp against scenario name. */
  readonly filter?: string | RegExp;
  /** Only run scenarios matching at least one of these tags. */
  readonly tags?: readonly string[];
  /** Override trial count across all scenarios. */
  readonly trials?: number;
  /** Override concurrency across all scenarios. */
  readonly concurrency?: number;
  /** Override per-trial timeout (ms). */
  readonly timeoutMs?: number;
  /** Override retry count for transient runtime errors. */
  readonly retries?: number;
  /** Stop scheduling new trials after the first failed scenario. */
  readonly failFast?: boolean;
  /** Abort execution gracefully. */
  readonly signal?: AbortSignal;
  readonly onTrialStart?: (event: { scenarioName: string; trial: number; totalTrials: number }) => void;
  readonly onTrialEnd?: (result: TrialResult<any, any>) => void;
  readonly onScenarioEnd?: (report: ScenarioReport<any, any>) => void;
}
