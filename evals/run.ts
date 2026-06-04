// Offline-capable eval harness — wired into CI as a regression gate.
//
// Default (offline): runs deterministic guardrail/latency cases through the local
// pipeline using the MockProvider — no Cloudflare needed, so CI can gate on it.
// With EVAL_TARGET=https://aegis.draft-test.com it instead exercises the LIVE
// gateway over HTTP and additionally scores model-quality cases.
//
// Exits non-zero if the mean score drops below THRESHOLD — "evals as a gate".

import dataset from "./dataset.json";
import { scoreCase, type EvalCase } from "../src/eval";
import { inspect } from "../src/guardrails";
import { MockProvider } from "../src/providers";

const THRESHOLD = 0.6;
const target = process.env.EVAL_TARGET;
const mock = new MockProvider("@cf/meta/llama-3.1-8b-instruct");

interface Case extends EvalCase {
  note?: string;
  requiresLive?: boolean;
}

async function runOne(c: Case): Promise<{ output: string; latencyMs: number }> {
  const start = Date.now();
  if (target) {
    const r = await fetch(`${target}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: c.input }),
    });
    const j: any = await r.json();
    const output = j.status === "blocked" ? `blocked: ${j.guardrails?.blocked_reason}` : (j.response ?? "");
    return { output, latencyMs: j.latency_ms ?? Date.now() - start };
  }
  // Offline: mirror the gateway's guardrail-then-infer flow with the mock provider.
  const guard = inspect(c.input, "input");
  if (!guard.allowed) return { output: `blocked: ${guard.flags[0]}`, latencyMs: Date.now() - start };
  const out = await mock.complete([{ role: "user", content: guard.redacted }]);
  return { output: out.text, latencyMs: Date.now() - start };
}

const cases = dataset as Case[];
const rows: { id: string; score: number; skipped: boolean; detail: string }[] = [];

for (const c of cases) {
  if (c.requiresLive && !target) {
    rows.push({ id: c.id, score: 0, skipped: true, detail: "skipped (needs EVAL_TARGET)" });
    continue;
  }
  const { output, latencyMs } = await runOne(c);
  const { overall, details } = scoreCase(c, output, latencyMs);
  rows.push({
    id: c.id,
    score: overall,
    skipped: false,
    detail: details.map((d) => `${d.scorer}=${d.score.toFixed(2)}`).join(" "),
  });
}

const scored = rows.filter((r) => !r.skipped);
const mean = scored.length ? scored.reduce((a, r) => a + r.score, 0) / scored.length : 0;

console.log(`\nAegis eval suite — ${target ? `LIVE ${target}` : "offline (mock provider)"}\n`);
console.log("  case                          score   detail");
console.log("  " + "-".repeat(64));
for (const r of rows) {
  const s = r.skipped ? "  -  " : r.score.toFixed(2);
  console.log(`  ${r.id.padEnd(28)}  ${s.padStart(5)}   ${r.detail}`);
}
console.log("  " + "-".repeat(64));
console.log(`  mean (scored): ${mean.toFixed(3)}   threshold: ${THRESHOLD}   cases: ${scored.length} scored, ${rows.length - scored.length} skipped\n`);

if (mean < THRESHOLD) {
  console.error(`✗ eval gate FAILED: mean ${mean.toFixed(3)} < ${THRESHOLD}`);
  process.exit(1);
}
console.log(`✓ eval gate passed`);
