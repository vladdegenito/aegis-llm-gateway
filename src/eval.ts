// Lightweight, deterministic eval scorers (no LLM-as-judge). Used by the offline
// eval harness (CI regression gate) and for the per-request "quality" pill shown
// in the dashboard. Each scorer returns a value in [0,1].

export interface EvalCase {
  id: string;
  input: string;
  scorers: ("keyword" | "json_valid" | "latency")[];
  expectKeywords?: string[];
  maxLatencyMs?: number;
}

export interface ScoreDetail {
  scorer: string;
  score: number;
}

/** Fraction of expected keywords present (case-insensitive). */
export function keywordScore(output: string, expected: string[]): number {
  if (!expected || expected.length === 0) return 1;
  const hay = output.toLowerCase();
  const hits = expected.filter((k) => hay.includes(k.toLowerCase())).length;
  return hits / expected.length;
}

/** 1 if the output parses as JSON, else 0. */
export function jsonValidScore(output: string): number {
  try {
    JSON.parse(output.trim());
    return 1;
  } catch {
    return 0;
  }
}

/** 1 if under the latency budget, else a linear decay to 0 at 2x the budget. */
export function latencyScore(latencyMs: number, maxLatencyMs: number): number {
  if (maxLatencyMs <= 0) return 1;
  if (latencyMs <= maxLatencyMs) return 1;
  const over = (latencyMs - maxLatencyMs) / maxLatencyMs;
  return Math.max(0, 1 - over);
}

/** Run all of a case's scorers and return per-scorer detail + the mean. */
export function scoreCase(
  c: EvalCase,
  output: string,
  latencyMs: number,
): { overall: number; details: ScoreDetail[] } {
  const details: ScoreDetail[] = [];
  for (const s of c.scorers) {
    if (s === "keyword") details.push({ scorer: s, score: keywordScore(output, c.expectKeywords ?? []) });
    else if (s === "json_valid") details.push({ scorer: s, score: jsonValidScore(output) });
    else if (s === "latency") details.push({ scorer: s, score: latencyScore(latencyMs, c.maxLatencyMs ?? 0) });
  }
  const overall = details.length ? details.reduce((a, d) => a + d.score, 0) / details.length : 0;
  return { overall: Math.round(overall * 1000) / 1000, details };
}
