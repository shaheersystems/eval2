import type { SuiteReport, ToolMap } from "../core/types.ts";

/**
 * Serialize a `SuiteReport` into clean JSON (stripping non-serializable helper methods
 * like `trace.tools` query functions).
 */
export function formatJsonReport<TOutput, TTools extends ToolMap>(
  report: SuiteReport<TOutput, TTools>,
  options: { pretty?: boolean } = {},
): string {
  const serializable = {
    ...report,
    scenarios: report.scenarios.map((sc) => ({
      ...sc,
      trials: sc.trials.map((trial) => {
        const { tools: _omitTools, ...plainTrace } = trial.trace;
        return {
          ...trial,
          trace: plainTrace,
        };
      }),
    })),
  };

  return JSON.stringify(serializable, null, options.pretty === false ? 0 : 2);
}
