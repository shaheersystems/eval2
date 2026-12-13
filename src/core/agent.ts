import type {
  Agent,
  AgentDefinition,
  DefaultToolMap,
  ToolMap,
} from "./types.ts";

/**
 * Define an agent adapter that can be evaluated across scenarios and suites.
 *
 * Optionally pass `<TInput, TOutput, TTools, TEnv>` for full autocomplete and
 * type checking on `emit.toolCall(...)` and suite graders.
 */
export function defineAgent<
  TInput = string,
  TOutput = string,
  TTools extends ToolMap = DefaultToolMap,
  TEnv = unknown,
>(
  definition: AgentDefinition<TInput, TOutput, TTools, TEnv>,
): Agent<TInput, TOutput, TTools, TEnv> {
  if (!definition.name.trim()) {
    throw new Error("defineAgent: `name` must be a non-empty string.");
  }

  return Object.freeze({
    ...definition,
    _brand: "eval2.Agent" as const,
  });
}

export function isAgent(value: unknown): value is Agent<any, any, any, any> {
  return (
    typeof value === "object" &&
    value !== null &&
    "_brand" in value &&
    (value as { _brand?: unknown })._brand === "eval2.Agent"
  );
}
