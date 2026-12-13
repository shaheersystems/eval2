import { describe, expect, test } from "bun:test";
import { TraceBuilder } from "../src/core/trace.ts";

type DemoTools = {
  search: { args: { query: string }; result: string[] };
  read: { args: { id: string }; result: string };
  write: { args: { id: string; text: string }; result: boolean };
};

describe("TraceBuilder & TraceToolQuery", () => {
  test("accumulates steps, tool calls, messages, artifacts, and usage", () => {
    const builder = new TraceBuilder<string, DemoTools>("find docs");
    const emit = builder.getEmitter();

    emit.message("user", "find docs");
    emit.step({
      kind: "llm",
      label: "plan",
      usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.001 },
    });
    emit.toolCall("search", { args: { query: "eval2" }, result: ["doc1"] });
    emit.toolCall("read", { args: { id: "doc1" }, result: "hello" });
    emit.toolCall("write", { args: { id: "doc1", text: "updated" }, result: true });
    emit.usage({ inputTokens: 50, outputTokens: 30, costUsd: 0.0005 });
    emit.artifact("diffLines", 4);
    emit.meta("model", "test-model");

    const trace = builder.finalize({ status: "ok", output: "done" });

    expect(trace.status).toBe("ok");
    expect(trace.output).toBe("done");
    expect(trace.steps).toHaveLength(1);
    expect(trace.toolCalls).toHaveLength(3);
    expect(trace.messages).toHaveLength(1);
    expect(trace.artifacts.diffLines).toBe(4);
    expect(trace.metadata.model).toBe("test-model");
    expect(trace.usage.inputTokens).toBe(150);
    expect(trace.usage.outputTokens).toBe(50);
    expect(trace.usage.totalTokens).toBe(200);
    expect(trace.usage.costUsd).toBeCloseTo(0.0015, 6);

    // Query helpers
    expect(trace.tools.names()).toEqual(["search", "read", "write"]);
    expect(trace.tools.count()).toBe(3);
    expect(trace.tools.count("read")).toBe(1);
    expect(trace.tools.called("search", (c) => c.args.query === "eval2")).toBe(true);
    expect(trace.tools.called("search", (c) => c.args.query === "other")).toBe(false);
    expect(trace.tools.first("read")?.result).toBe("hello");
    expect(trace.tools.last("write")?.args.text).toBe("updated");

    // Sequence modes
    expect(trace.tools.orderMatches(["search", "write"], "subsequence")).toBe(true);
    expect(trace.tools.orderMatches(["search", "write"], "contiguous")).toBe(false);
    expect(trace.tools.orderMatches(["read", "write"], "contiguous")).toBe(true);
    expect(trace.tools.orderMatches(["search", "read", "write"], "exact")).toBe(true);
    expect(trace.tools.orderMatches(["search", "read"], "exact")).toBe(false);
  });
});
