// Core builders
export { defineAgent, isAgent } from "./core/agent.ts";
export { scenario, isScenario } from "./core/scenario.ts";
export {
  suite,
  isSuite,
  DEFAULT_CONCURRENCY,
  DEFAULT_PASS_THRESHOLD,
  DEFAULT_RETRIES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TRIALS,
} from "./core/suite.ts";

// Execution engine
export { runSuite } from "./core/runner.ts";

// Trace & statistics utilities
export {
  TraceBuilder,
  createTraceToolQuery,
  normalizeUsage,
  addUsage,
  serializeError,
} from "./core/trace.ts";
export {
  passAtK,
  passPowK,
  percentile,
  mean,
  stdDev,
  clamp01,
  computeScenarioStats,
  computeSuiteSummary,
} from "./core/stats.ts";

// Graders
export { grade, createGradeFactory, runSingleGrader } from "./graders/index.ts";
export type { GradeNamespace } from "./graders/index.ts";

// Reporters
export { formatTerminalReport } from "./reporters/terminal.ts";
export type { TerminalReportOptions } from "./reporters/terminal.ts";
export { formatJsonReport } from "./reporters/json.ts";

// Types
export type {
  Agent,
  AgentContext,
  AgentDefinition,
  AgentRunResult,
  AnyToolCall,
  BudgetOptions,
  DefaultToolMap,
  GradeContext,
  GradeOutput,
  GradeResult,
  Grader,
  GraderKind,
  GraderStage,
  Message,
  MessageRole,
  NoToolCalledOptions,
  RunOptions,
  Scenario,
  ScenarioConfig,
  ScenarioEnv,
  ScenarioEnvContext,
  ScenarioReport,
  ScenarioStats,
  SchemaValidator,
  SequenceMode,
  Step,
  StepInput,
  StepKind,
  Suite,
  SuiteBudget,
  SuiteBuilderHelpers,
  SuiteConfig,
  SuiteReport,
  SuiteSummary,
  TextMatchOptions,
  ToolArgs,
  ToolCall,
  ToolCallInput,
  ToolCalledOptions,
  ToolCountOptions,
  ToolMap,
  ToolName,
  ToolResult,
  ToolSequenceOptions,
  ToolSpec,
  Trace,
  TraceEmitter,
  TraceError,
  TraceStatus,
  TraceToolQuery,
  TrialResult,
  TypedGradeFactory,
  Usage,
  UsageInput,
  WeightedGraderItem,
} from "./core/types.ts";
