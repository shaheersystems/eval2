import type {
  DefaultToolMap,
  ToolMap,
  TypedGradeFactory,
} from "../core/types.ts";
import { all, any, gate, not, weighted } from "./combinators.ts";
import {
  assert,
  budget,
  contains,
  custom,
  exact,
  matches,
  noToolCalled,
  schema,
  toolCalled,
  toolCount,
  toolSequence,
} from "./deterministic.ts";

export function createGradeFactory<
  TOutput = unknown,
  TTools extends ToolMap = DefaultToolMap,
>(): TypedGradeFactory<TOutput, TTools> {
  return {
    toolCalled: (name, options) => toolCalled<TOutput, TTools, typeof name>(name, options),
    noToolCalled: (name, options) => noToolCalled<TOutput, TTools, typeof name>(name, options),
    toolSequence: (sequence, options) => toolSequence<TOutput, TTools>(sequence, options),
    toolCount: (options) => toolCount<TOutput, TTools>(options),
    budget: (options) => budget<TOutput, TTools>(options),
    contains: (needle, options) => contains<TOutput, TTools>(needle, options),
    matches: (pattern, options) => matches<TOutput, TTools>(pattern, options),
    exact: (expected, options) =>
      expected === undefined
        ? exact<TOutput, TTools>(undefined, options)
        : exact<TOutput, TTools>(expected, options),
    schema: (validator, options) => schema<any, TOutput, TTools>(validator, options),
    assert: (name, predicate, options) => assert<TOutput, TTools, any, any>(name, predicate, options),
    custom: (name, fn, options) => custom<TOutput, TTools, any, any>(name, fn, options),
    all: (graders, options) => all<TOutput, TTools, any, any>(graders, options),
    any: (graders, options) => any<TOutput, TTools, any, any>(graders, options),
    weighted: (items, options) => weighted<TOutput, TTools, any, any>(items, options),
    gate: (grader) => gate<TOutput, TTools, any, any>(grader),
    not: (grader, options) => not<TOutput, TTools, any, any>(grader, options),
  };
}

export interface GradeNamespace extends TypedGradeFactory<unknown, DefaultToolMap> {
  /** Create a grade factory pre-bound to your agent's `TOutput` and `TTools` types. */
  for<TOutput = unknown, TTools extends ToolMap = DefaultToolMap>(): TypedGradeFactory<
    TOutput,
    TTools
  >;
}

const baseFactory = createGradeFactory<unknown, DefaultToolMap>();

export const grade: GradeNamespace = {
  ...baseFactory,
  for<TOutput = unknown, TTools extends ToolMap = DefaultToolMap>() {
    return createGradeFactory<TOutput, TTools>();
  },
};

export { runSingleGrader } from "./combinators.ts";
