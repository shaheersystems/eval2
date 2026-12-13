import { describe, expect, test } from "bun:test";
import { mean, passAtK, passPowK, percentile, stdDev } from "../src/core/stats.ts";

describe("stats", () => {
  test("passAtK matches exact unbiased hypergeometric formula", () => {
    expect(passAtK(5, 0, 1)).toBe(0);
    expect(passAtK(5, 0, 5)).toBe(0);
    expect(passAtK(5, 5, 1)).toBe(1);
    expect(passAtK(5, 5, 5)).toBe(1);

    // n=5, c=1, k=1 => 1/5 = 0.2
    expect(passAtK(5, 1, 1)).toBeCloseTo(0.2, 6);
    // n=5, c=1, k=2 => 1 - C(4,2)/C(5,2) = 1 - 6/10 = 0.4
    expect(passAtK(5, 1, 2)).toBeCloseTo(0.4, 6);
    // n=5, c=2, k=4 => n - c = 3 < 4 => guaranteed 1
    expect(passAtK(5, 2, 4)).toBe(1);
    // n=4, c=2, k=2 => 1 - C(2,2)/C(4,2) = 1 - 1/6 = 5/6
    expect(passAtK(4, 2, 2)).toBeCloseTo(5 / 6, 6);
  });

  test("passPowK matches exact unbiased tau-bench formula", () => {
    expect(passPowK(5, 0, 1)).toBe(0);
    expect(passPowK(5, 5, 5)).toBe(1);

    // n=5, c=4, k=1 => 4/5 = 0.8
    expect(passPowK(5, 4, 1)).toBeCloseTo(0.8, 6);
    // n=5, c=4, k=3 => C(4,3)/C(5,3) = 4/10 = 0.4
    expect(passPowK(5, 4, 3)).toBeCloseTo(0.4, 6);
    // n=5, c=4, k=5 => C(4,5)/C(5,5) = 0
    expect(passPowK(5, 4, 5)).toBe(0);
    // k > n falls back to (c/n)^k
    expect(passPowK(2, 1, 3)).toBeCloseTo(0.125, 6);
  });

  test("percentile, mean, and stdDev handle edge cases", () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([42], 95)).toBe(42);
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBeCloseTo(48, 6);

    expect(mean([])).toBe(0);
    expect(mean([0.5, 1, 0.75])).toBeCloseTo(0.75, 6);

    expect(stdDev([1])).toBe(0);
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2, 6);
  });
});
