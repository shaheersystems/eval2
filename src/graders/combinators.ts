import { clamp01 } from "../core/stats.ts";
import type {
  DefaultToolMap,
  GradeContext,
  GradeResult,
  Grader,
  ToolMap,
  WeightedGraderItem,
} from "../core/types.ts";

export async function runSingleGrader<
  TOutput,
  TTools extends ToolMap,
  TEnv,
  TExpected,
>(
  grader: Grader<TOutput, TTools, TEnv, TExpected>,
  ctx: GradeContext<TOutput, TTools, TEnv, TExpected>,
): Promise<GradeResult> {
  const start = Date.now();
  try {
    const out = await grader.evaluate(ctx);
    return {
      ...out,
      name: grader.name,
      score: clamp01(out.score),
      durationMs: Math.max(0, Date.now() - start),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      name: grader.name,
      score: 0,
      pass: false,
      reason: `Grader threw an error: ${message}`,
      durationMs: Math.max(0, Date.now() - start),
    };
  }
}

export function all<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
>(
  graders: readonly Grader<TOutput, TTools, TEnv, TExpected>[],
  options: { name?: string } = {},
): Grader<TOutput, TTools, TEnv, TExpected> {
  return {
    name: options.name ?? `all(${graders.length})`,
    kind: graders.some((g) => g.kind === "llm") ? "llm" : "deterministic",
    stage: "score",
    weight: 1,
    async evaluate(ctx) {
      if (graders.length === 0) {
        return { score: 1, pass: true, reason: "No child graders.", children: [] };
      }
      const children = await Promise.all(graders.map((g) => runSingleGrader(g, ctx)));
      const pass = children.every((c) => c.pass);
      const score = clamp01(children.reduce((acc, c) => acc + c.score, 0) / children.length);
      const failed = children.filter((c) => !c.pass);

      return {
        score,
        pass,
        reason: pass
          ? `All ${children.length} graders passed.`
          : `${failed.length}/${children.length} failed: ${failed.map((f) => f.name).join(", ")}.`,
        children,
      };
    },
  };
}

export function any<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
>(
  graders: readonly Grader<TOutput, TTools, TEnv, TExpected>[],
  options: { name?: string } = {},
): Grader<TOutput, TTools, TEnv, TExpected> {
  return {
    name: options.name ?? `any(${graders.length})`,
    kind: graders.some((g) => g.kind === "llm") ? "llm" : "deterministic",
    stage: "score",
    weight: 1,
    async evaluate(ctx) {
      if (graders.length === 0) {
        return { score: 0, pass: false, reason: "No child graders.", children: [] };
      }
      const children = await Promise.all(graders.map((g) => runSingleGrader(g, ctx)));
      const pass = children.some((c) => c.pass);
      const score = Math.max(...children.map((c) => c.score));
      const passedNames = children.filter((c) => c.pass).map((c) => c.name);

      return {
        score,
        pass,
        reason: pass
          ? `Matched ${passedNames.join(", ")}.`
          : `None of ${children.length} graders passed.`,
        children,
      };
    },
  };
}

export function weighted<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
>(
  items: readonly WeightedGraderItem<TOutput, TTools, TEnv, TExpected>[],
  options: { name?: string; threshold?: number } = {},
): Grader<TOutput, TTools, TEnv, TExpected> {
  const threshold = options.threshold ?? 0.7;

  return {
    name: options.name ?? `weighted(${items.length})`,
    kind: items.some((i) => i.grader.kind === "llm") ? "llm" : "deterministic",
    stage: "score",
    weight: 1,
    async evaluate(ctx) {
      if (items.length === 0) {
        return { score: 1, pass: true, reason: "No weighted graders.", children: [] };
      }
      const totalWeight = items.reduce((acc, item) => acc + Math.max(0, item.weight), 0);
      if (totalWeight <= 0) {
        return {
          score: 0,
          pass: false,
          reason: "Total weight must be greater than 0.",
          children: [],
        };
      }

      const children = await Promise.all(items.map((item) => runSingleGrader(item.grader, ctx)));
      let weightedSum = 0;
      for (let i = 0; i < items.length; i++) {
        weightedSum += children[i]!.score * Math.max(0, items[i]!.weight);
      }

      const score = clamp01(weightedSum / totalWeight);
      const pass = score >= threshold;

      return {
        score,
        pass,
        reason: `Weighted score ${(score * 100).toFixed(1)}% (threshold ${(threshold * 100).toFixed(0)}%).`,
        children,
      };
    },
  };
}

/**
 * Marks a grader as a gating check: gate graders run first, and if any gate fails,
 * remaining non-gate graders are skipped to save time and LLM judge cost.
 */
export function gate<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
>(
  grader: Grader<TOutput, TTools, TEnv, TExpected>,
): Grader<TOutput, TTools, TEnv, TExpected> {
  return {
    ...grader,
    stage: "gate",
  };
}

export function not<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
  TExpected = unknown,
>(
  grader: Grader<TOutput, TTools, TEnv, TExpected>,
  options: { name?: string } = {},
): Grader<TOutput, TTools, TEnv, TExpected> {
  return {
    name: options.name ?? `not(${grader.name})`,
    kind: grader.kind,
    stage: grader.stage,
    weight: grader.weight,
    async evaluate(ctx) {
      const child = await runSingleGrader(grader, ctx);
      const pass = !child.pass;
      const score = clamp01(1 - child.score);
      return {
        score,
        pass,
        reason: pass
          ? `Inverted '${grader.name}' passed.`
          : `Expected '${grader.name}' to fail, but it passed.`,
        children: [child],
      };
    },
  };
}
