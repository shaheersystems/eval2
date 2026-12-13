import type {
  AnyToolCall,
  DefaultToolMap,
  Message,
  MessageRole,
  SequenceMode,
  Step,
  StepInput,
  ToolCall,
  ToolCallInput,
  ToolMap,
  ToolName,
  Trace,
  TraceEmitter,
  TraceError,
  TraceStatus,
  TraceToolQuery,
  Usage,
  UsageInput,
} from "./types.ts";

export function normalizeUsage(input?: UsageInput): Usage {
  const inputTokens = input?.inputTokens ?? 0;
  const outputTokens = input?.outputTokens ?? 0;
  const totalTokens = input?.totalTokens ?? inputTokens + outputTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(input?.cachedTokens !== undefined ? { cachedTokens: input.cachedTokens } : {}),
    ...(input?.costUsd !== undefined ? { costUsd: input.costUsd } : {}),
  };
}

export function addUsage(base: Usage, delta?: UsageInput): Usage {
  if (!delta) return base;
  const norm = normalizeUsage(delta);
  const cachedTokens =
    base.cachedTokens !== undefined || norm.cachedTokens !== undefined
      ? (base.cachedTokens ?? 0) + (norm.cachedTokens ?? 0)
      : undefined;
  const costUsd =
    base.costUsd !== undefined || norm.costUsd !== undefined
      ? (base.costUsd ?? 0) + (norm.costUsd ?? 0)
      : undefined;
  return {
    inputTokens: base.inputTokens + norm.inputTokens,
    outputTokens: base.outputTokens + norm.outputTokens,
    totalTokens: base.totalTokens + norm.totalTokens,
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

export function serializeError(err: unknown): TraceError {
  if (err instanceof Error) {
    const code =
      "code" in err && typeof (err as { code?: unknown }).code === "string"
        ? (err as { code: string }).code
        : undefined;
    return {
      name: err.name || "Error",
      message: err.message,
      ...(err.stack ? { stack: err.stack } : {}),
      ...(code ? { code } : {}),
    };
  }
  return {
    name: "Error",
    message: typeof err === "string" ? err : String(err),
  };
}

export function createTraceToolQuery<TTools extends ToolMap = DefaultToolMap>(
  toolCalls: readonly AnyToolCall<TTools>[],
): TraceToolQuery<TTools> {
  function all(): readonly AnyToolCall<TTools>[];
  function all<K extends ToolName<TTools>>(name: K): readonly ToolCall<TTools, K>[];
  function all<K extends ToolName<TTools>>(name?: K): readonly AnyToolCall<TTools>[] {
    if (name === undefined) return toolCalls;
    return toolCalls.filter((call): call is ToolCall<TTools, K> => call.name === name);
  }

  return {
    called<K extends ToolName<TTools>>(
      name: K,
      predicate?: (call: ToolCall<TTools, K>) => boolean,
    ): boolean {
      const matching = all(name);
      if (!predicate) return matching.length > 0;
      return matching.some(predicate);
    },
    all,
    first<K extends ToolName<TTools>>(name: K): ToolCall<TTools, K> | undefined {
      return all(name)[0];
    },
    last<K extends ToolName<TTools>>(name: K): ToolCall<TTools, K> | undefined {
      const list = all(name);
      return list[list.length - 1];
    },
    count(name?: ToolName<TTools>): number {
      return name === undefined ? toolCalls.length : all(name).length;
    },
    names(): readonly ToolName<TTools>[] {
      return toolCalls.map((c) => c.name);
    },
    orderMatches(
      sequence: readonly ToolName<TTools>[],
      mode: SequenceMode = "subsequence",
    ): boolean {
      const actual = toolCalls.map((c) => c.name);
      if (sequence.length === 0) {
        return mode === "exact" ? actual.length === 0 : true;
      }

      if (mode === "exact") {
        if (actual.length !== sequence.length) return false;
        return sequence.every((expectedName, idx) => actual[idx] === expectedName);
      }

      if (mode === "contiguous") {
        if (sequence.length > actual.length) return false;
        for (let start = 0; start <= actual.length - sequence.length; start++) {
          let matched = true;
          for (let offset = 0; offset < sequence.length; offset++) {
            if (actual[start + offset] !== sequence[offset]) {
              matched = false;
              break;
            }
          }
          if (matched) return true;
        }
        return false;
      }

      // Default: "subsequence" (in-order, allowing intervening tool calls)
      let cursor = 0;
      for (const name of actual) {
        if (name === sequence[cursor]) {
          cursor++;
          if (cursor === sequence.length) return true;
        }
      }
      return false;
    },
  };
}

export class TraceBuilder<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
> {
  readonly id: string;
  readonly startedAt: number;
  private readonly input: unknown;
  private readonly steps: Step<TTools>[] = [];
  private readonly toolCalls: AnyToolCall<TTools>[] = [];
  private readonly messages: Message[] = [];
  private readonly artifacts: Record<string, unknown> = {};
  private readonly metadata: Record<string, unknown> = {};
  private usageTotals: Usage = normalizeUsage();
  private toolCallSeq = 0;

  constructor(input: unknown, id: string = crypto.randomUUID()) {
    this.id = id;
    this.input = input;
    this.startedAt = Date.now();
  }

  getEmitter(): TraceEmitter<TTools> {
    return {
      step: (input: StepInput<TTools>): Step<TTools> => {
        const index = this.steps.length;
        const stepUsage = input.usage ? normalizeUsage(input.usage) : undefined;
        if (stepUsage) {
          this.usageTotals = addUsage(this.usageTotals, stepUsage);
        }
        const step: Step<TTools> = {
          index,
          kind: input.kind ?? "custom",
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.content !== undefined ? { content: input.content } : {}),
          ...(input.toolCalls !== undefined ? { toolCalls: [...input.toolCalls] } : {}),
          ...(stepUsage !== undefined ? { usage: stepUsage } : {}),
          ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
          timestamp: Date.now(),
          ...(input.metadata !== undefined ? { metadata: { ...input.metadata } } : {}),
        };
        this.steps.push(step);

        if (input.toolCalls) {
          for (const call of input.toolCalls) {
            if (!this.toolCalls.some((existing) => existing.id === call.id)) {
              this.toolCalls.push(call);
            }
          }
        }
        return step;
      },

      toolCall: <K extends ToolName<TTools>>(
        name: K,
        input: ToolCallInput<TTools, K>,
      ): ToolCall<TTools, K> => {
        const call: ToolCall<TTools, K> = {
          id: input.id ?? `tc_${++this.toolCallSeq}`,
          name,
          args: input.args,
          ...(input.result !== undefined ? { result: input.result } : {}),
          ...(input.error !== undefined ? { error: input.error } : {}),
          ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
          timestamp: Date.now(),
          stepIndex: input.stepIndex ?? this.steps.length,
        };
        this.toolCalls.push(call as AnyToolCall<TTools>);
        return call;
      },

      message: (
        role: MessageRole,
        content: string,
        extra?: { name?: string; toolCallId?: string; metadata?: Record<string, unknown> },
      ): Message => {
        const msg: Message = {
          role,
          content,
          ...(extra?.name !== undefined ? { name: extra.name } : {}),
          ...(extra?.toolCallId !== undefined ? { toolCallId: extra.toolCallId } : {}),
          timestamp: Date.now(),
          ...(extra?.metadata !== undefined ? { metadata: { ...extra.metadata } } : {}),
        };
        this.messages.push(msg);
        return msg;
      },

      usage: (delta: UsageInput): void => {
        this.usageTotals = addUsage(this.usageTotals, delta);
      },

      artifact: (key: string, value: unknown): void => {
        this.artifacts[key] = value;
      },

      meta: (key: string, value: unknown): void => {
        this.metadata[key] = value;
      },
    };
  }

  addUsage(delta?: UsageInput): void {
    this.usageTotals = addUsage(this.usageTotals, delta);
  }

  mergeMetadata(meta?: Readonly<Record<string, unknown>>): void {
    if (!meta) return;
    Object.assign(this.metadata, meta);
  }

  finalize(params: {
    status: TraceStatus;
    output?: TOutput;
    error?: unknown;
  }): Trace<TOutput, TTools> {
    const endedAt = Date.now();
    const frozenToolCalls = Object.freeze([...this.toolCalls]);
    const frozenSteps = Object.freeze([...this.steps]);
    const frozenMessages = Object.freeze([...this.messages]);
    const frozenArtifacts = Object.freeze({ ...this.artifacts });
    const frozenMetadata = Object.freeze({ ...this.metadata });

    return Object.freeze({
      id: this.id,
      input: this.input,
      output: params.output,
      status: params.status,
      ...(params.error !== undefined ? { error: serializeError(params.error) } : {}),
      steps: frozenSteps,
      toolCalls: frozenToolCalls,
      messages: frozenMessages,
      artifacts: frozenArtifacts,
      usage: Object.freeze({ ...this.usageTotals }),
      startedAt: this.startedAt,
      endedAt,
      durationMs: Math.max(0, endedAt - this.startedAt),
      metadata: frozenMetadata,
      tools: createTraceToolQuery<TTools>(frozenToolCalls),
    });
  }
}
