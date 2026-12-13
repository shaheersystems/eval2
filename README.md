# eval2

A TypeScript-first, **trajectory-native** evaluation library for AI Agents.

Agents aren't pure `(input) => output` functions — they are stochastic, multi-step trajectories with tool calls, side effects, cost/latency budgets, and multi-turn conversations. `eval2` models trajectories, `pass@k` / `pass^k` reliability, and composable graders as first-class primitives.

See [PLAN.md](./PLAN.md) for the full 4-phase roadmap.

## Quick Example

```ts
import { defineAgent, suite, runSuite, formatTerminalReport } from "eval2";

type Tools = {
  lookupOrder: { args: { orderId: string }; result: { totalUsd: number } };
  issueRefund: { args: { orderId: string; amountUsd: number }; result: { refundId: string } };
};

const supportAgent = defineAgent<string, string, Tools>({
  name: "support-agent",
  async run({ input, emit }) {
    emit.toolCall("lookupOrder", { args: { orderId: "4821" }, result: { totalUsd: 49 } });
    emit.toolCall("issueRefund", {
      args: { orderId: "4821", amountUsd: 49 },
      result: { refundId: "RF-4821" },
    });
    return {
      output: "Refunded $49 for order #4821 (ref RF-4821).",
      usage: { inputTokens: 210, outputTokens: 55, costUsd: 0.0008 },
    };
  },
});

export default suite("support-agent", {
  agent: supportAgent,
  trials: 3, // computes pass@3 and pass^3 automatically
  scenarios: ({ scenario, grade }) => [
    scenario("refunds damaged order", {
      input: "Order #4821 arrived cracked, please refund it.",
      grades: [
        grade.gate(grade.toolCalled("lookupOrder", { args: { orderId: "4821" } })),
        grade.toolCalled("issueRefund", {
          after: "lookupOrder",
          where: (args) => args.amountUsd === 49,
        }),
        grade.toolSequence(["lookupOrder", "issueRefund"], { mode: "exact" }),
        grade.contains(["$49", "RF-4821"]),
        grade.budget({ maxToolCalls: 4, maxCostUsd: 0.01 }),
      ],
    }),
  ],
});
```

## CLI

```bash
# Discover and run all *.eval.ts suites
bun run src/cli/main.ts run

# Run a specific suite with overrides
bun run src/cli/main.ts run examples/support-agent.eval.ts --trials 5 --verbose

# Filter by tag or name, or output JSON for CI
bun run src/cli/main.ts run --tag billing --json
```

## Development

```bash
bun install
bun run typecheck
bun test
bun run example
```
