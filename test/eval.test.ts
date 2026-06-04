import { describe, expect, test } from "bun:test";
import { jsonValidScore, keywordScore, latencyScore, scoreCase } from "../src/eval";

describe("keywordScore", () => {
  test("fraction of expected keywords found", () => {
    expect(keywordScore("John is 30 years old", ["John", "30"])).toBe(1);
    expect(keywordScore("John only", ["John", "30"])).toBe(0.5);
    expect(keywordScore("anything", [])).toBe(1);
  });
});

describe("jsonValidScore", () => {
  test("1 for valid json, 0 otherwise", () => {
    expect(jsonValidScore('{"a":1}')).toBe(1);
    expect(jsonValidScore("not json")).toBe(0);
  });
});

describe("latencyScore", () => {
  test("1 within budget, decays past it", () => {
    expect(latencyScore(500, 1000)).toBe(1);
    expect(latencyScore(1500, 1000)).toBeCloseTo(0.5, 6);
    expect(latencyScore(3000, 1000)).toBe(0);
  });
});

describe("scoreCase", () => {
  test("averages the requested scorers", () => {
    const res = scoreCase(
      { id: "c1", input: "x", scorers: ["keyword", "json_valid"], expectKeywords: ["a"] },
      '{"a":1}',
      10,
    );
    // keyword: 'a' present in '{"a":1}' => 1 ; json_valid => 1 ; mean = 1
    expect(res.overall).toBe(1);
    expect(res.details).toHaveLength(2);
  });
});
