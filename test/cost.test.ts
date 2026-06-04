import { describe, expect, test } from "bun:test";
import { costUsd, estimateTokens, preflightCostUsd, reconcileUsage } from "../src/cost";

describe("estimateTokens", () => {
  test("uses ~4 chars per token", () => {
    expect(estimateTokens("12345678")).toBe(2);
    expect(estimateTokens("")).toBe(0);
  });
});

describe("reconcileUsage", () => {
  test("prefers reported counts when present", () => {
    const u = reconcileUsage({ tokensIn: 100, tokensOut: 50 }, "ignored", "ignored");
    expect(u).toEqual({ tokensIn: 100, tokensOut: 50, estimated: false });
  });
  test("falls back to estimation when counts missing", () => {
    const u = reconcileUsage(undefined, "abcd", "efghijkl");
    expect(u.estimated).toBe(true);
    expect(u.tokensIn).toBe(1);
    expect(u.tokensOut).toBe(2);
  });
});

describe("costUsd", () => {
  test("computes cost from the price table", () => {
    // 1M input tokens @ $0.15/M = $0.15
    const c = costUsd("@cf/meta/llama-3.1-8b-instruct", {
      tokensIn: 1_000_000,
      tokensOut: 0,
      estimated: false,
    });
    expect(c).toBeCloseTo(0.15, 6);
  });
  test("never silently zero for an unknown model", () => {
    const c = costUsd("@cf/unknown/model", { tokensIn: 1000, tokensOut: 1000, estimated: true });
    expect(c).toBeGreaterThan(0);
  });
});

describe("preflightCostUsd", () => {
  test("accounts for assumed max output tokens", () => {
    const c = preflightCostUsd("@cf/meta/llama-3.1-8b-instruct", "hello", 512);
    expect(c).toBeGreaterThan(0);
  });
});
