import { describe, expect, test } from "bun:test";
import { TraceBuilder } from "../src/core/trace.ts";
import type { GradeContext, Trace } from "../src/core/types.ts";
import { grade, runSingleGrader } from "../src/graders/index.ts";

type DemoTools = {
  lookup: { args: { id: string; verbose?: boolean }; result: { ok: boolean } };
  edit: { args: { path: string; patch: string }; result: boolean };
  deleteAll: { args: { confirm: boolean }; result: void };
};

function makeCtx<TOutput = string>(
  trace: Trace<TOutput, DemoTools>,
  expected?: unknown,
): GradeContext<TOutput, DemoTools, undefined, unknown> {
  return {
    trace,
    output: trace.output,
    input: trace.input,
    expected,
    env: undefined,
    scenarioName: "test-scenario",
    trial: 1,
    signal: new AbortController().signal,
  };
}

function buildSampleTrace(): Trace<string, DemoTools> {
  const b = new TraceBuilder<string, DemoTools>("fix bug");
  const emit = b.getEmitter();
  emit.step({ kind: "llm", usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.002 } });
  emit.toolCall("lookup", { args: { id: "42", verbose: true }, result: { ok: true } });
  emit.step({ kind: "llm", usage: { inputTokens: 120, outputTokens: 80, costUsd: 0.003 } });
  emit.toolCall("edit", { args: { path: "src/app.ts", patch: "+1" }, result: true });
  return b.finalize({ status: "ok", output: "Fixed bug in src/app.ts (ticket #42)." });
}

describe("deterministic graders", () => {
  const g = grade.for<string, DemoTools>();

  test("toolCalled validates args, where, ordering, and counts", async () => {
    const ctx = makeCtx(buildSampleTrace());

    expect((await runSingleGrader(g.toolCalled("lookup", { args: { id: "42" } }), ctx)).pass).toBe(true);
    expect((await runSingleGrader(g.toolCalled("lookup", { args: { id: "99" } }), ctx)).pass).toBe(false);
    expect(
      (await runSingleGrader(g.toolCalled("edit", { after: "lookup", where: (a) => a.path.endsWith(".ts") }), ctx))
        .pass,
    ).toBe(true);
    expect((await runSingleGrader(g.toolCalled("lookup", { after: "edit" }), ctx)).pass).toBe(false);
    expect((await runSingleGrader(g.toolCalled("lookup", { before: "edit", times: 1 }), ctx)).pass).toBe(true);
    expect((await runSingleGrader(g.toolCalled("lookup", { minTimes: 2 }), ctx)).pass).toBe(false);
  });

  test("noToolCalled supports predicate filtering", async () => {
    const ctx = makeCtx(buildSampleTrace());

    expect((await runSingleGrader(g.noToolCalled("deleteAll"), ctx)).pass).toBe(true);
    expect(
      (await runSingleGrader(g.noToolCalled("edit", { where: (a) => a.path.includes(".test.") }), ctx)).pass,
    ).toBe(true);
    expect(
      (await runSingleGrader(g.noToolCalled("edit", { where: (a) => a.path === "src/app.ts" }), ctx)).pass,
    ).toBe(false);
  });

  test("toolSequence and toolCount", async () => {
    const ctx = makeCtx(buildSampleTrace());

    expect((await runSingleGrader(g.toolSequence(["lookup", "edit"], { mode: "exact" }), ctx)).pass).toBe(true);
    const partial = await runSingleGrader(g.toolSequence(["lookup", "deleteAll"], { mode: "subsequence" }), ctx);
    expect(partial.pass).toBe(false);
    expect(partial.score).toBeCloseTo(0.5, 6);

    expect((await runSingleGrader(g.toolCount({ exact: 2 }), ctx)).pass).toBe(true);
    expect((await runSingleGrader(g.toolCount({ tool: "edit", min: 1, max: 1 }), ctx)).pass).toBe(true);
    expect((await runSingleGrader(g.toolCount({ max: 1 }), ctx)).pass).toBe(false);
  });

  test("budget checks steps, toolCalls, tokens, and cost", async () => {
    const ctx = makeCtx(buildSampleTrace());

    expect(
      (await runSingleGrader(g.budget({ maxSteps: 3, maxToolCalls: 2, maxTokens: 400, maxCostUsd: 0.01 }), ctx)).pass,
    ).toBe(true);

    const exceeded = await runSingleGrader(
      g.budget({ maxSteps: 1, maxToolCalls: 5, maxTokens: 100, maxCostUsd: 0.01 }),
      ctx,
    );
    expect(exceeded.pass).toBe(false);
    expect(exceeded.score).toBeCloseTo(0.5, 6); // 2 of 4 limits satisfied
    expect(exceeded.evidence).toHaveLength(2);
  });

  test("contains, matches, exact, and schema validators", async () => {
    const ctx = makeCtx(buildSampleTrace(), "Fixed bug in src/app.ts (ticket #42).");

    expect((await runSingleGrader(g.contains(["src/app.ts", "#42"]), ctx)).pass).toBe(true);
    expect((await runSingleGrader(g.contains(["#42", "missing"], { mode: "any" }), ctx)).pass).toBe(true);
    const halfMatch = await runSingleGrader(g.contains(["#42", "missing"], { mode: "all" }), ctx);
    expect(halfMatch.pass).toBe(false);
    expect(halfMatch.score).toBeCloseTo(0.5, 6);

    expect((await runSingleGrader(g.matches(/ticket #\d+/), ctx)).pass).toBe(true);
    expect((await runSingleGrader(g.exact(), ctx)).pass).toBe(true);
    expect((await runSingleGrader(g.exact("something else"), ctx)).pass).toBe(false);

    // Standard Schema v1 style
    const standardSchema = {
      "~standard": {
        validate: (v: unknown) =>
          typeof v === "string" && v.includes("#42")
            ? { value: v }
            : { issues: [{ message: "must include ticket number" }] },
      },
    };
    expect((await runSingleGrader(g.schema(standardSchema), ctx)).pass).toBe(true);

    // Classic Zod safeParse style
    const zodLike = {
      safeParse: (v: unknown) =>
        typeof v === "number"
          ? { success: true as const, data: v }
          : { success: false as const, error: { issues: [{ message: "expected number" }] } },
    };
    const badZod = await runSingleGrader(g.schema(zodLike), ctx);
    expect(badZod.pass).toBe(false);
    expect(badZod.reason).toContain("expected number");

    // Plain predicate function
    expect((await runSingleGrader(g.schema((v) => typeof v === "string"), ctx)).pass).toBe(true);
  });

  test("combinators: all, any, weighted, not", async () => {
    const ctx = makeCtx(buildSampleTrace());
    const passG = g.contains("#42");
    const failG = g.contains("nope");

    const allRes = await runSingleGrader(g.all([passG, failG]), ctx);
    expect(allRes.pass).toBe(false);
    expect(allRes.score).toBeCloseTo(0.5, 6);
    expect(allRes.children).toHaveLength(2);

    const anyRes = await runSingleGrader(g.any([passG, failG]), ctx);
    expect(anyRes.pass).toBe(true);
    expect(anyRes.score).toBe(1);

    const weightedRes = await runSingleGrader(
      g.weighted(
        [
          { grader: passG, weight: 3 },
          { grader: failG, weight: 1 },
        ],
        { threshold: 0.7 },
      ),
      ctx,
    );
    expect(weightedRes.pass).toBe(true);
    expect(weightedRes.score).toBeCloseTo(0.75, 6);

    const notRes = await runSingleGrader(g.not(failG), ctx);
    expect(notRes.pass).toBe(true);
    expect(notRes.score).toBe(1);
  });
});
