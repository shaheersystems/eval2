import { describe, expect, test } from "bun:test";
import {
  defineAgent,
  formatJsonReport,
  formatTerminalReport,
  grade,
  runSuite,
  scenario,
  suite,
} from "../src/index.ts";
import { parseCliArgs, runCli } from "../src/cli/main.ts";

describe("runSuite engine", () => {
  test("computes stochastic pass@k, pass^k, flakiness, and respects passThreshold", async () => {
    const stochasticAgent = defineAgent<string, string>({
      name: "flaky-agent",
      async run({ trial }) {
        // Passes on trials 1, 2, 3 and fails on trial 4
        return trial <= 3 ? "SUCCESS" : "WRONG";
      },
    });

    const s = suite("stochastic-test", {
      agent: stochasticAgent,
      trials: 4,
      passThreshold: 0.75,
      scenarios: [
        scenario("75% reliable", {
          input: "go",
          grades: [grade.exact("SUCCESS")],
        }),
      ],
    });

    const report = await runSuite(s);
    const sc = report.scenarios[0]!;

    expect(report.pass).toBe(true);
    expect(sc.pass).toBe(true);
    expect(sc.stats.trials).toBe(4);
    expect(sc.stats.passed).toBe(3);
    expect(sc.stats.failed).toBe(1);
    expect(sc.stats.passRate).toBeCloseTo(0.75, 6);
    expect(sc.stats.passAtK).toBe(1);
    expect(sc.stats.passPowK).toBe(0);
    expect(sc.stats.flaky).toBe(true);
  });

  test("enforces concurrency limit", async () => {
    let active = 0;
    let peak = 0;

    const slowAgent = defineAgent<string, string>({
      name: "slow-agent",
      async run() {
        active++;
        peak = Math.max(peak, active);
        await Bun.sleep(25);
        active--;
        return "ok";
      },
    });

    const s = suite("concurrency-test", {
      agent: slowAgent,
      trials: 6,
      concurrency: 2,
      scenarios: [
        scenario("parallel trials", {
          input: "ping",
          grades: [grade.exact("ok")],
        }),
      ],
    });

    const report = await runSuite(s);
    expect(report.pass).toBe(true);
    expect(peak).toBeLessThanOrEqual(2);
    expect(report.scenarios[0]!.trials.map((t) => t.trial)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test("short-circuits score graders when a gate grader fails", async () => {
    let expensiveCalled = false;

    const agent = defineAgent<string, string>({
      name: "simple-agent",
      run: () => "bad output",
    });

    const s = suite("gate-test", {
      agent,
      scenarios: [
        scenario("gated scenario", {
          input: "hello",
          grades: [
            grade.gate(grade.contains("REQUIRED_PREFIX")),
            grade.custom("expensive-judge", () => {
              expensiveCalled = true;
              return { score: 1, pass: true };
            }),
          ],
        }),
      ],
    });

    const report = await runSuite(s);
    const trial = report.scenarios[0]!.trials[0]!;

    expect(expensiveCalled).toBe(false);
    expect(trial.gatedOut).toBe(true);
    expect(trial.pass).toBe(false);
    expect(trial.grades[1]!.skipped).toBe(true);
  });

  test("always runs env.teardown even when agent throws or times out", async () => {
    const tornDown: number[] = [];

    const brokenAgent = defineAgent<string, string, Record<string, { args: unknown; result: unknown }>, { id: number }>({
      name: "broken-agent",
      async run({ input }) {
        if (input === "timeout") {
          await Bun.sleep(200);
          return "too late";
        }
        throw new Error("boom");
      },
    });

    const s = suite("env-lifecycle", {
      agent: brokenAgent,
      timeoutMs: 30,
      env: {
        setup: ({ trial }) => ({ id: trial }),
        teardown: (env) => {
          tornDown.push(env.id);
        },
      },
      scenarios: [
        scenario("throws", { input: "crash", grades: [grade.contains("ok")] }),
        scenario("times out", { input: "timeout", grades: [grade.contains("ok")] }),
      ],
    });

    const report = await runSuite(s);
    expect(report.pass).toBe(false);
    expect(report.scenarios[0]!.trials[0]!.trace.status).toBe("error");
    expect(report.scenarios[1]!.trials[0]!.trace.status).toBe("timeout");
    expect(tornDown).toHaveLength(2);
  });

  test("retries transient runtime errors and succeeds on subsequent attempt", async () => {
    let calls = 0;

    const flakyRuntimeAgent = defineAgent<string, string>({
      name: "flaky-runtime",
      async run() {
        calls++;
        if (calls < 2) throw new Error("429 rate limit");
        return "recovered";
      },
    });

    const s = suite("retry-test", {
      agent: flakyRuntimeAgent,
      retries: 2,
      scenarios: [
        scenario("recovers after transient error", {
          input: "go",
          grades: [grade.exact("recovered")],
        }),
      ],
    });

    const report = await runSuite(s);
    const trial = report.scenarios[0]!.trials[0]!;
    expect(report.pass).toBe(true);
    expect(trial.attempts).toBe(2);
  });

  test("supports filtering by name, tags, skip, only, and suite budget", async () => {
    const agent = defineAgent<string, string>({
      name: "echo",
      run: ({ input }) => ({ output: input, usage: { inputTokens: 10, outputTokens: 10, costUsd: 0.05 } }),
    });

    const s = suite("filter-and-budget", {
      agent,
      budget: { maxCostUsd: 0.02 },
      scenarios: [
        scenario("alpha billing", { tags: ["billing"], input: "a", grades: [grade.exact("a")] }),
        scenario("beta safety", { tags: ["safety"], input: "b", grades: [grade.exact("b")] }),
        scenario("gamma skipped", { skip: true, tags: ["billing"], input: "c", grades: [grade.exact("c")] }),
      ],
    });

    const report = await runSuite(s, { tags: ["billing"] });
    expect(report.scenarios[0]!.skipped).toBe(false);
    expect(report.scenarios[1]!.skipped).toBe(true);
    expect(report.scenarios[2]!.skipped).toBe(true);
    expect(report.summary.passedScenarios).toBe(1);
    // Cost was $0.05 > $0.02 budget
    expect(report.budgetExceeded).toBeDefined();
    expect(report.pass).toBe(false);

    // Reporters produce valid strings
    const terminalOut = formatTerminalReport(report, { color: false, verbose: true });
    expect(terminalOut).toContain("filter-and-budget");
    expect(terminalOut).toContain("Budget exceeded");

    const jsonOut = JSON.parse(formatJsonReport(report)) as { suiteName: string };
    expect(jsonOut.suiteName).toBe("filter-and-budget");
  });

  test("CLI parses arguments and runs the support-agent example suite", async () => {
    const parsed = parseCliArgs([
      "run",
      "examples/support-agent.eval.ts",
      "--trials",
      "2",
      "--tag",
      "billing",
      "--json",
    ]);
    expect(parsed.command).toBe("run");
    expect(parsed.trials).toBe(2);
    expect(parsed.tags).toEqual(["billing"]);
    expect(parsed.json).toBe(true);

    const captured: string[] = [];
    const exitCode = await runCli(
      ["run", "examples/support-agent.eval.ts", "--trials", "2", "--json"],
      process.cwd(),
      { stdout: (line) => captured.push(line) },
    );
    expect(exitCode).toBe(0);
    const parsedReport = JSON.parse(captured.join("\n")) as {
      suiteName: string;
      pass: boolean;
      summary: { totalTrials: number };
    };
    expect(parsedReport.suiteName).toBe("support-agent");
    expect(parsedReport.pass).toBe(true);
    expect(parsedReport.summary.totalTrials).toBe(6);
  });
});
