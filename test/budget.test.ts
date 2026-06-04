import { describe, expect, test } from "bun:test";
import { budgetUtilisation, decideBudget } from "../src/budget";

describe("decideBudget", () => {
  test("allows a request that stays within the cap", () => {
    const d = decideBudget(5, 1, 10);
    expect(d.allowed).toBe(true);
    expect(d.remainingUsd).toBeCloseTo(5, 6);
    expect(d.reason).toBeUndefined();
  });

  test("allows a request that lands exactly on the cap", () => {
    expect(decideBudget(9, 1, 10).allowed).toBe(true);
  });

  test("rejects a request that would exceed the cap (hard cap)", () => {
    const d = decideBudget(9.5, 1, 10);
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("budget_exhausted");
  });

  test("clamps remaining to zero when over budget", () => {
    expect(decideBudget(12, 1, 10).remainingUsd).toBe(0);
  });
});

describe("budgetUtilisation", () => {
  test("returns a clamped fraction", () => {
    expect(budgetUtilisation(5, 10)).toBeCloseTo(0.5, 6);
    expect(budgetUtilisation(20, 10)).toBe(1);
    expect(budgetUtilisation(1, 0)).toBe(1);
  });
});
