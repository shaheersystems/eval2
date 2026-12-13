import { clamp01 } from "../core/stats.ts";
import type {
  BudgetOptions,
  DefaultToolMap,
  GradeContext,
  GradeOutput,
  Grader,
  GraderKind,
  GraderStage,
  NoToolCalledOptions,
  SchemaValidator,
  TextMatchOptions,
  ToolCall,
  ToolCalledOptions,
  ToolCountOptions,
  ToolMap,
  ToolName,
  ToolSequenceOptions,
} from "../core/types.ts";

// ---------------------------------------------------------------------------
// Internal Matching Helpers
// ---------------------------------------------------------------------------

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp && b instanceof RegExp) return a.source === b.source && a.flags === b.flags;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => deepEqual(item, b[idx]));
  }

  if (typeof a === "object" && typeof b === "object") {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj);
    const bKeys = Object.keys(bObj);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.prototype.hasOwnProperty.call(bObj, key) && deepEqual(aObj[key], bObj[key]));
  }

  return false;
}

export function partialMatch(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) return true;
  if (expected === null || actual === null || typeof expected !== "object" || typeof actual !== "object") {
    return false;
  }

  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    return expected.every((item, idx) => partialMatch(actual[idx], item));
  }

  const actualObj = actual as Record<string, unknown>;
  const expectedObj = expected as Record<string, unknown>;
  for (const key of Object.keys(expectedObj)) {
    if (!Object.prototype.hasOwnProperty.call(actualObj, key)) return false;
    if (!partialMatch(actualObj[key], expectedObj[key])) return false;
  }
  return true;
}

function outputToString(output: unknown): string {
  if (typeof output === "string") return output;
  if (output === undefined || output === null) return "";
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

// ---------------------------------------------------------------------------
// Tool & Trajectory Graders
// ---------------------------------------------------------------------------

export function toolCalled<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  K extends ToolName<TTools> = ToolName<TTools>,
>(
  toolName: K,
  options: ToolCalledOptions<TTools, K> = {},
): Grader<TOutput, TTools, any, any> {
  const graderName = options.name ?? `toolCalled(${toolName})`;

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ trace }) {
      const allCalls = trace.toolCalls;
      const indexedMatches: Array<{ index: number; call: ToolCall<TTools, K> }> = [];

      for (let i = 0; i < allCalls.length; i++) {
        const call = allCalls[i]!;
        if (call.name !== toolName) continue;
        const typedCall = call as ToolCall<TTools, K>;
        if (options.args !== undefined && !partialMatch(typedCall.args, options.args)) continue;
        if (options.where && !options.where(typedCall.args, typedCall)) continue;
        indexedMatches.push({ index: i, call: typedCall });
      }

      const count = indexedMatches.length;

      if (count === 0) {
        const observed = trace.tools.names();
        return {
          score: 0,
          pass: false,
          reason:
            observed.length === 0
              ? `Expected tool '${toolName}' to be called, but no tools were called.`
              : `Expected tool '${toolName}' to be called (matching constraints), observed: [${observed.join(", ")}].`,
        };
      }

      if (options.times !== undefined && count !== options.times) {
        return {
          score: 0,
          pass: false,
          reason: `Expected tool '${toolName}' to be called exactly ${options.times} time(s), got ${count}.`,
        };
      }

      if (options.minTimes !== undefined && count < options.minTimes) {
        return {
          score: clamp01(count / options.minTimes),
          pass: false,
          reason: `Expected tool '${toolName}' to be called at least ${options.minTimes} time(s), got ${count}.`,
        };
      }

      if (options.maxTimes !== undefined && count > options.maxTimes) {
        return {
          score: 0,
          pass: false,
          reason: `Expected tool '${toolName}' to be called at most ${options.maxTimes} time(s), got ${count}.`,
        };
      }

      if (options.after !== undefined) {
        const afterIndices: number[] = [];
        for (let i = 0; i < allCalls.length; i++) {
          if (allCalls[i]!.name === options.after) afterIndices.push(i);
        }
        const firstAfter = afterIndices[0];
        if (firstAfter === undefined) {
          return {
            score: 0,
            pass: false,
            reason: `Expected '${toolName}' to be called after '${options.after}', but '${options.after}' was never called.`,
          };
        }
        const hasMatchAfter = indexedMatches.some((m) => m.index > firstAfter);
        if (!hasMatchAfter) {
          return {
            score: 0,
            pass: false,
            reason: `Expected '${toolName}' to be called after '${options.after}', observed order: [${trace.tools.names().join(", ")}].`,
          };
        }
      }

      if (options.before !== undefined) {
        const beforeIndices: number[] = [];
        for (let i = 0; i < allCalls.length; i++) {
          if (allCalls[i]!.name === options.before) beforeIndices.push(i);
        }
        const lastBefore = beforeIndices[beforeIndices.length - 1];
        if (lastBefore === undefined) {
          return {
            score: 0,
            pass: false,
            reason: `Expected '${toolName}' to be called before '${options.before}', but '${options.before}' was never called.`,
          };
        }
        const hasMatchBefore = indexedMatches.some((m) => m.index < lastBefore);
        if (!hasMatchBefore) {
          return {
            score: 0,
            pass: false,
            reason: `Expected '${toolName}' to be called before '${options.before}', observed order: [${trace.tools.names().join(", ")}].`,
          };
        }
      }

      return {
        score: 1,
        pass: true,
        reason: `Tool '${toolName}' matched (${count} call${count === 1 ? "" : "s"}).`,
      };
    },
  };
}

export function noToolCalled<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  K extends ToolName<TTools> = ToolName<TTools>,
>(
  toolName: K,
  options: NoToolCalledOptions<TTools, K> = {},
): Grader<TOutput, TTools, any, any> {
  const graderName = options.name ?? `noToolCalled(${toolName})`;

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ trace }) {
      const violations = trace.tools.all(toolName).filter((call) => {
        if (options.args !== undefined && !partialMatch(call.args, options.args)) return false;
        if (options.where && !options.where(call.args, call)) return false;
        return true;
      });

      if (violations.length > 0) {
        return {
          score: 0,
          pass: false,
          reason: `Forbidden tool '${toolName}' was called ${violations.length} time(s).`,
          evidence: violations.map((v) => `${v.name}(${JSON.stringify(v.args)})`),
        };
      }

      return {
        score: 1,
        pass: true,
        reason: `Tool '${toolName}' was not called.`,
      };
    },
  };
}

export function toolSequence<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(
  sequence: readonly ToolName<TTools>[],
  options: ToolSequenceOptions = {},
): Grader<TOutput, TTools, any, any> {
  const mode = options.mode ?? "subsequence";
  const graderName = options.name ?? `toolSequence(${sequence.join(" -> ")})`;

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ trace }) {
      const matched = trace.tools.orderMatches(sequence, mode);
      const actual = trace.tools.names();

      if (matched) {
        return {
          score: 1,
          pass: true,
          reason: `Matched ${mode} tool sequence [${sequence.join(" -> ")}].`,
        };
      }

      // Compute partial progress score for subsequence matching
      let prefixMatched = 0;
      for (const name of actual) {
        if (name === sequence[prefixMatched]) {
          prefixMatched++;
          if (prefixMatched === sequence.length) break;
        }
      }
      const partialScore = sequence.length > 0 ? clamp01(prefixMatched / sequence.length) : 0;

      return {
        score: mode === "subsequence" ? partialScore : 0,
        pass: false,
        reason: `Expected ${mode} sequence [${sequence.join(" -> ")}], observed [${actual.join(" -> ")}].`,
      };
    },
  };
}

export function toolCount<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(
  options: ToolCountOptions<TTools>,
): Grader<TOutput, TTools, any, any> {
  const target = options.tool ?? "all tools";
  const graderName = options.name ?? `toolCount(${target})`;

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ trace }) {
      const count = trace.tools.count(options.tool);
      const failures: string[] = [];

      if (options.exact !== undefined && count !== options.exact) {
        failures.push(`expected exactly ${options.exact}, got ${count}`);
      }
      if (options.min !== undefined && count < options.min) {
        failures.push(`expected at least ${options.min}, got ${count}`);
      }
      if (options.max !== undefined && count > options.max) {
        failures.push(`expected at most ${options.max}, got ${count}`);
      }

      if (failures.length > 0) {
        return {
          score: 0,
          pass: false,
          reason: `Tool count check for ${target} failed: ${failures.join("; ")}.`,
        };
      }

      return {
        score: 1,
        pass: true,
        reason: `Tool count for ${target} is ${count}.`,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Budget & Resource Graders
// ---------------------------------------------------------------------------

export function budget<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(
  options: BudgetOptions,
): Grader<TOutput, TTools, any, any> {
  const graderName = options.name ?? "budget";

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ trace }) {
      const checks: Array<{ ok: boolean; detail: string }> = [];

      if (options.maxSteps !== undefined) {
        const steps = trace.steps.length;
        checks.push({
          ok: steps <= options.maxSteps,
          detail: `steps ${steps} <= ${options.maxSteps}`,
        });
      }
      if (options.maxToolCalls !== undefined) {
        const calls = trace.toolCalls.length;
        checks.push({
          ok: calls <= options.maxToolCalls,
          detail: `toolCalls ${calls} <= ${options.maxToolCalls}`,
        });
      }
      if (options.maxDurationMs !== undefined) {
        checks.push({
          ok: trace.durationMs <= options.maxDurationMs,
          detail: `duration ${trace.durationMs}ms <= ${options.maxDurationMs}ms`,
        });
      }
      if (options.maxInputTokens !== undefined) {
        checks.push({
          ok: trace.usage.inputTokens <= options.maxInputTokens,
          detail: `inputTokens ${trace.usage.inputTokens} <= ${options.maxInputTokens}`,
        });
      }
      if (options.maxOutputTokens !== undefined) {
        checks.push({
          ok: trace.usage.outputTokens <= options.maxOutputTokens,
          detail: `outputTokens ${trace.usage.outputTokens} <= ${options.maxOutputTokens}`,
        });
      }
      if (options.maxTokens !== undefined) {
        checks.push({
          ok: trace.usage.totalTokens <= options.maxTokens,
          detail: `totalTokens ${trace.usage.totalTokens} <= ${options.maxTokens}`,
        });
      }
      if (options.maxCostUsd !== undefined) {
        const cost = trace.usage.costUsd ?? 0;
        checks.push({
          ok: cost <= options.maxCostUsd,
          detail: `cost $${cost.toFixed(5)} <= $${options.maxCostUsd.toFixed(5)}`,
        });
      }

      if (checks.length === 0) {
        return { score: 1, pass: true, reason: "No budget limits specified." };
      }

      const failed = checks.filter((c) => !c.ok);
      const passedCount = checks.length - failed.length;
      const score = clamp01(passedCount / checks.length);

      if (failed.length > 0) {
        return {
          score,
          pass: false,
          reason: `Budget exceeded: ${failed.map((f) => f.detail.replace("<=", ">")).join(", ")}.`,
          evidence: failed.map((f) => f.detail.replace("<=", ">")),
        };
      }

      return {
        score: 1,
        pass: true,
        reason: `Within budget (${checks.map((c) => c.detail).join(", ")}).`,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Output & Schema Graders
// ---------------------------------------------------------------------------

export function contains<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(
  needle: string | readonly string[],
  options: TextMatchOptions = {},
): Grader<TOutput, TTools, any, any> {
  const needles = Array.isArray(needle) ? needle : [needle];
  const caseSensitive = options.caseSensitive ?? false;
  const mode = options.mode ?? "all";
  const graderName =
    options.name ??
    `contains(${needles.length === 1 ? JSON.stringify(needles[0]) : `${needles.length} terms`})`;

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ output }) {
      const text = outputToString(output);
      const haystack = caseSensitive ? text : text.toLowerCase();

      const matched: string[] = [];
      const missing: string[] = [];
      for (const term of needles) {
        const query = caseSensitive ? term : term.toLowerCase();
        if (haystack.includes(query)) {
          matched.push(term);
        } else {
          missing.push(term);
        }
      }

      if (needles.length === 0) {
        return { score: 1, pass: true, reason: "Empty needle list." };
      }

      const pass = mode === "any" ? matched.length > 0 : missing.length === 0;
      const score = mode === "any" ? (pass ? 1 : 0) : clamp01(matched.length / needles.length);

      return {
        score,
        pass,
        reason: pass
          ? `Output matched ${matched.length}/${needles.length} expected term(s).`
          : `Output missing: ${missing.map((m) => JSON.stringify(m)).join(", ")}.`,
      };
    },
  };
}

export function matches<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(
  pattern: RegExp,
  options: { name?: string } = {},
): Grader<TOutput, TTools, any, any> {
  const graderName = options.name ?? `matches(${pattern.toString()})`;

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ output }) {
      const text = outputToString(output);
      // Reset lastIndex for stateful global/sticky regexes
      pattern.lastIndex = 0;
      const pass = pattern.test(text);
      return {
        score: pass ? 1 : 0,
        pass,
        reason: pass
          ? `Output matched ${pattern.toString()}.`
          : `Output did not match ${pattern.toString()}.`,
      };
    },
  };
}

export function exact<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(
  expectedValue?: unknown,
  options: { name?: string } = {},
): Grader<TOutput, TTools, any, any> {
  const hasExplicitExpected = arguments.length > 0 && expectedValue !== undefined;
  const graderName = options.name ?? "exact";

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    evaluate({ output, expected }) {
      const target = hasExplicitExpected ? expectedValue : expected;
      const pass = deepEqual(output, target);
      return {
        score: pass ? 1 : 0,
        pass,
        reason: pass
          ? "Output exactly matched expected value."
          : `Expected ${JSON.stringify(target)}, received ${JSON.stringify(output)}.`,
      };
    },
  };
}

export function schema<
  TValid = unknown,
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(
  validator: SchemaValidator<TValid>,
  options: { name?: string } = {},
): Grader<TOutput, TTools, any, any> {
  const graderName = options.name ?? "schema";

  return {
    name: graderName,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    async evaluate({ output }) {
      // 1. Plain validator function
      if (typeof validator === "function") {
        const res = validator(output);
        if (typeof res === "boolean") {
          return {
            score: res ? 1 : 0,
            pass: res,
            reason: res ? "Output satisfied schema validator." : "Output failed schema validator.",
          };
        }
        return {
          score: res.ok ? 1 : 0,
          pass: res.ok,
          reason:
            res.reason ??
            (res.ok ? "Output satisfied schema validator." : "Output failed schema validator."),
        };
      }

      // 2. Standard Schema v1 (~standard.validate)
      if ("~standard" in validator) {
        const res = await validator["~standard"].validate(output);
        if (!res.issues || res.issues.length === 0) {
          return { score: 1, pass: true, reason: "Output matched schema." };
        }
        const issues = res.issues.map((i) => i.message);
        return {
          score: 0,
          pass: false,
          reason: `Schema validation failed: ${issues.join("; ")}`,
          evidence: issues,
        };
      }

      // 3. Classic Zod-like safeParse
      const res = validator.safeParse(output);
      if (res.success) {
        return { score: 1, pass: true, reason: "Output matched schema." };
      }
      const issues =
        res.error.issues?.map((i) => i.message) ??
        (res.error.message ? [res.error.message] : ["Unknown schema validation error"]);
      return {
        score: 0,
        pass: false,
        reason: `Schema validation failed: ${issues.join("; ")}`,
        evidence: issues,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Custom & Assertion Graders
// ---------------------------------------------------------------------------

export function assert<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
>(
  name: string,
  predicate: (ctx: GradeContext<TOutput, TTools, TEnv, TExpected>) => boolean | Promise<boolean>,
  options: { reason?: string } = {},
): Grader<TOutput, TTools, TEnv, TExpected> {
  return {
    name,
    kind: "deterministic",
    stage: "score",
    weight: 1,
    async evaluate(ctx) {
      const pass = Boolean(await predicate(ctx));
      return {
        score: pass ? 1 : 0,
        pass,
        reason: pass ? `Assertion '${name}' passed.` : (options.reason ?? `Assertion '${name}' failed.`),
      };
    },
  };
}

export function custom<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
>(
  name: string,
  fn: (ctx: GradeContext<TOutput, TTools, TEnv, TExpected>) => GradeOutput | Promise<GradeOutput>,
  options: { kind?: GraderKind; stage?: GraderStage; weight?: number } = {},
): Grader<TOutput, TTools, TEnv, TExpected> {
  return {
    name,
    kind: options.kind ?? "custom",
    stage: options.stage ?? "score",
    weight: options.weight ?? 1,
    async evaluate(ctx) {
      const result = await fn(ctx);
      return {
        ...result,
        score: clamp01(result.score),
      };
    },
  };
}
