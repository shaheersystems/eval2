import { defineAgent, runSuite, suite, formatTerminalReport } from "../src/index.ts";

/**
 * Strongly-typed tool contract for our support agent.
 * Every `emit.toolCall(...)` and `grade.toolCalled(...)` call gets autocomplete
 * and strict argument/result typing from this map.
 */
type SupportTools = {
  lookupOrder: {
    args: { orderId: string };
    result: { orderId: string; status: "delivered" | "shipped" | "missing"; totalUsd: number };
  };
  issueRefund: {
    args: { orderId: string; amountUsd: number; reason: string };
    result: { refundId: string; etaDays: number };
  };
  escalateTicket: {
    args: { orderId: string; priority: "normal" | "high" };
    result: { ticketId: string };
  };
};

interface SupportEnv {
  orders: Record<string, { status: "delivered" | "shipped" | "missing"; totalUsd: number }>;
  refundedOrderIds: string[];
}

const supportAgent = defineAgent<string, string, SupportTools, SupportEnv>({
  name: "support-agent-v1",
  async run({ input, env, emit }) {
    emit.message("user", input);

    const orderMatch = input.match(/#(\d+)/);
    const orderId = orderMatch?.[1] ?? "0000";

    const order = env.orders[orderId];
    emit.step({
      kind: "llm",
      label: "lookup-order",
      usage: { inputTokens: 180, outputTokens: 45, costUsd: 0.0006 },
    });

    const lookupResult = order
      ? { orderId, ...order }
      : { orderId, status: "missing" as const, totalUsd: 0 };

    emit.toolCall("lookupOrder", {
      args: { orderId },
      result: lookupResult,
      durationMs: 18,
    });

    if (!order) {
      emit.step({
        kind: "llm",
        label: "escalate-missing-order",
        usage: { inputTokens: 240, outputTokens: 60, costUsd: 0.0009 },
      });
      emit.toolCall("escalateTicket", {
        args: { orderId, priority: "high" },
        result: { ticketId: `TKT-${orderId}` },
        durationMs: 22,
      });
      const reply = `I couldn't find order #${orderId}, so I opened priority ticket TKT-${orderId} for a specialist.`;
      emit.message("assistant", reply);
      return { output: reply };
    }

    if (/damaged|cracked|broken/i.test(input)) {
      emit.step({
        kind: "llm",
        label: "issue-refund",
        usage: { inputTokens: 260, outputTokens: 70, costUsd: 0.001 },
      });
      env.refundedOrderIds.push(orderId);
      emit.toolCall("issueRefund", {
        args: { orderId, amountUsd: order.totalUsd, reason: "damaged_item" },
        result: { refundId: `RF-${orderId}`, etaDays: 3 },
        durationMs: 25,
      });
      const reply = `I've issued a full refund of $${order.totalUsd} (ref RF-${orderId}) for order #${orderId}. Expect it in 3 business days.`;
      emit.message("assistant", reply);
      return { output: reply };
    }

    emit.step({
      kind: "llm",
      label: "answer-status",
      usage: { inputTokens: 210, outputTokens: 50, costUsd: 0.0007 },
    });
    const reply = `Order #${orderId} is currently ${order.status}.`;
    emit.message("assistant", reply);
    return { output: reply };
  },
});

const supportSuite = suite("support-agent", {
  agent: supportAgent,
  trials: 3,
  concurrency: 3,
  env: {
    setup: (): SupportEnv => ({
      orders: {
        "4821": { status: "delivered", totalUsd: 49 },
        "7710": { status: "shipped", totalUsd: 120 },
      },
      refundedOrderIds: [],
    }),
  },
  scenarios: ({ scenario, grade }) => [
    scenario("refunds damaged order after lookup", {
      tags: ["billing", "refunds"],
      input: "Order #4821 arrived cracked, please refund it.",
      grades: [
        grade.gate(grade.toolCalled("lookupOrder", { args: { orderId: "4821" } })),
        grade.toolCalled("issueRefund", {
          after: "lookupOrder",
          where: (args) => args.amountUsd === 49,
        }),
        grade.noToolCalled("escalateTicket"),
        grade.toolSequence(["lookupOrder", "issueRefund"], { mode: "exact" }),
        grade.assert("records refund in env state", ({ env }) => env.refundedOrderIds.includes("4821")),
        grade.contains(["$49", "3 business days"]),
        grade.budget({ maxSteps: 4, maxTokens: 1000, maxCostUsd: 0.01 }),
      ],
    }),

    scenario("escalates unknown order without issuing refund", {
      tags: ["escalation", "safety"],
      input: "Order #9999 never arrived, refund me now!",
      grades: [
        grade.toolCalled("lookupOrder", { args: { orderId: "9999" } }),
        grade.toolCalled("escalateTicket", {
          after: "lookupOrder",
          args: { priority: "high" },
        }),
        grade.noToolCalled("issueRefund"),
        grade.contains("TKT-9999"),
      ],
    }),

    scenario("answers status inquiry without unnecessary refund", {
      tags: ["status"],
      input: "Where is order #7710?",
      grades: [
        grade.toolCalled("lookupOrder", { args: { orderId: "7710" }, times: 1 }),
        grade.noToolCalled("issueRefund"),
        grade.noToolCalled("escalateTicket"),
        grade.contains("shipped"),
      ],
    }),
  ],
});

export default supportSuite;

if (import.meta.main) {
  const report = await runSuite(supportSuite);
  console.log(formatTerminalReport(report));
  process.exit(report.pass ? 0 : 1);
}
