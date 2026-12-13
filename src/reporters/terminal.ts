import type { SuiteReport, ToolMap } from "../core/types.ts";

export interface TerminalReportOptions {
  readonly color?: boolean;
  readonly verbose?: boolean;
}

function createAnsi(enabled: boolean) {
  const wrap = (code: string) => (text: string) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    bold: wrap("1"),
    dim: wrap("2"),
    red: wrap("31"),
    green: wrap("32"),
    yellow: wrap("33"),
    blue: wrap("34"),
    cyan: wrap("36"),
    gray: wrap("90"),
  };
}

function fmtPct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function fmtCost(usd: number): string {
  if (usd <= 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}

function fmtTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return `${Math.round(tokens)}`;
}

function scoreBar(score: number, width = 10): string {
  const filled = Math.round(Math.max(0, Math.min(1, score)) * width);
  return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
}

/**
 * Format a `SuiteReport` into a crisp, readable terminal report.
 */
export function formatTerminalReport<TOutput, TTools extends ToolMap>(
  report: SuiteReport<TOutput, TTools>,
  options: TerminalReportOptions = {},
): string {
  const useColor = options.color ?? (typeof process !== "undefined" && Boolean(process.stdout?.isTTY));
  const c = createAnsi(useColor);
  const lines: string[] = [];

  const statusBadge = report.pass ? c.green(c.bold("PASS")) : c.red(c.bold("FAIL"));
  lines.push("");
  lines.push(
    `${c.bold(c.cyan("eval2"))}  ${c.bold(report.suiteName)}  ${c.dim(`(agent: ${report.agentName})`)}  ${statusBadge}`,
  );
  lines.push(c.gray("─".repeat(76)));

  for (const sc of report.scenarios) {
    if (sc.skipped) {
      lines.push(`  ${c.gray("○")} ${c.gray(sc.name)}  ${c.dim("skipped")}`);
      continue;
    }

    const icon = sc.pass
      ? sc.stats.flaky
        ? c.yellow("◐")
        : c.green("✓")
      : c.red("✗");

    const trialsLabel =
      sc.stats.trials > 1
        ? c.dim(
            ` ${sc.stats.passed}/${sc.stats.trials} trials · pass@${sc.stats.trials} ${fmtPct(sc.stats.passAtK)} · pass^${sc.stats.trials} ${fmtPct(sc.stats.passPowK)}`,
          )
        : "";

    const scoreColor =
      sc.stats.meanScore >= 0.8
        ? c.green
        : sc.stats.meanScore >= 0.5
          ? c.yellow
          : c.red;

    const bar = scoreColor(scoreBar(sc.stats.meanScore, 8));
    const scoreStr = scoreColor(fmtPct(sc.stats.meanScore).padStart(4));
    const timingStr = c.dim(fmtMs(sc.stats.meanDurationMs));
    const tokenStr = sc.stats.totalTokens > 0 ? c.dim(` · ${fmtTokens(sc.stats.meanTokens)} tok`) : "";
    const costStr = sc.stats.totalCostUsd > 0 ? c.dim(` · ${fmtCost(sc.stats.meanCostUsd)}`) : "";
    const flakyBadge = sc.stats.flaky ? ` ${c.yellow("[FLAKY]")}` : "";

    lines.push(
      `  ${icon} ${c.bold(sc.name)}  ${bar} ${scoreStr}${trialsLabel}  ${timingStr}${tokenStr}${costStr}${flakyBadge}`,
    );

    // Show failed trials (or all trials in verbose mode)
    const trialsToShow = options.verbose
      ? sc.trials
      : sc.trials.filter((t) => !t.pass);

    for (const trial of trialsToShow) {
      const trialPrefix =
        sc.stats.trials > 1 ? `trial #${trial.trial}` : "details";
      const headerColor = trial.pass ? c.green : c.red;
      const toolSeq = trial.trace.tools.names();
      const toolInfo = toolSeq.length > 0 ? c.dim(` tools=[${toolSeq.join(" → ")}]`) : "";

      if (trial.trace.status !== "ok") {
        lines.push(
          `      ${headerColor(trialPrefix)}: ${c.red(trial.trace.status.toUpperCase())} ${trial.trace.error?.message ?? ""}`,
        );
        continue;
      }

      if (options.verbose || !trial.pass) {
        lines.push(
          `      ${headerColor(trialPrefix)} (${fmtPct(trial.score)}, ${fmtMs(trial.trace.durationMs)})${toolInfo}`,
        );
      }

      for (const g of trial.grades) {
        if (!options.verbose && g.pass) continue;
        const gIcon = g.skipped
          ? c.gray("–")
          : g.pass
            ? c.green("✓")
            : c.red("✗");
        const reasonText = g.reason ? c.dim(` — ${g.reason}`) : "";
        lines.push(`        ${gIcon} ${g.name} (${fmtPct(g.score)})${reasonText}`);
      }
    }
  }

  lines.push(c.gray("─".repeat(76)));

  const s = report.summary;
  const scenarioSummary = [
    c.green(`${s.passedScenarios} passed`),
    s.failedScenarios > 0 ? c.red(`${s.failedScenarios} failed`) : null,
    s.skippedScenarios > 0 ? c.gray(`${s.skippedScenarios} skipped`) : null,
    s.flakyScenarios > 0 ? c.yellow(`${s.flakyScenarios} flaky`) : null,
  ]
    .filter(Boolean)
    .join(c.dim(", "));

  lines.push(
    `  Scenarios: ${scenarioSummary} ${c.dim(`(${s.totalTrials} trial${s.totalTrials === 1 ? "" : "s"})`)}`,
  );

  const metrics: string[] = [
    `Score: ${c.bold(fmtPct(s.meanScore))}`,
    `Pass rate: ${c.bold(fmtPct(s.overallPassRate))}`,
    `Duration: ${c.bold(fmtMs(s.totalDurationMs))}`,
  ];
  if (s.totalTokens > 0) metrics.push(`Tokens: ${c.bold(fmtTokens(s.totalTokens))}`);
  if (s.totalCostUsd > 0) metrics.push(`Cost: ${c.bold(fmtCost(s.totalCostUsd))}`);
  lines.push(`  ${metrics.join(c.dim("  ·  "))}`);

  if (report.budgetExceeded) {
    lines.push(`  ${c.red(c.bold("Budget exceeded:"))} ${c.red(report.budgetExceeded)}`);
  }

  lines.push("");
  return lines.join("\n");
}
