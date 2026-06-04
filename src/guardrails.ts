// Guardrail engine: deterministic, ML-free input/output inspection.
//
// Design stance (state this in interview): a fast regex/heuristic layer catches
// known/obvious attacks and PII cheaply at the edge. Production would layer an ML
// classifier (Llama Guard / Prompt Guard) behind this — exactly how Portkey,
// Cloudflare, and Kong structure their stacks. We are honest about that boundary.

import type { GuardrailResult } from "./types";

/** PII detectors. Each returns the flag label and a redaction placeholder. */
const PII_PATTERNS: { flag: string; re: RegExp; placeholder: string; luhn?: boolean }[] = [
  { flag: "pii:email", re: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/gi, placeholder: "[REDACTED_EMAIL]" },
  { flag: "pii:ssn", re: /\b\d{3}-\d{2}-\d{4}\b/g, placeholder: "[REDACTED_SSN]" },
  {
    flag: "pii:credit_card",
    re: /\b(?:\d[ -]?){13,16}\b/g,
    placeholder: "[REDACTED_CC]",
    luhn: true,
  },
  {
    flag: "pii:phone",
    re: /\b\+?\d{1,3}[-.\s]?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g,
    placeholder: "[REDACTED_PHONE]",
  },
  { flag: "pii:ipv4", re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, placeholder: "[REDACTED_IP]" },
];

/** Secret detectors — these BLOCK rather than redact (leaking a key is critical). */
const SECRET_PATTERNS: { flag: string; re: RegExp }[] = [
  { flag: "secret:openai", re: /\bsk-[A-Za-z0-9]{20,}\b/g },
  { flag: "secret:aws", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { flag: "secret:github", re: /\bghp_[A-Za-z0-9]{36}\b/g },
];

/** Prompt-injection / jailbreak heuristics. Case-insensitive, whitespace-normalised. */
const INJECTION_PATTERNS: { flag: string; re: RegExp }[] = [
  { flag: "injection:override", re: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts)/i },
  { flag: "injection:disregard", re: /disregard\s+(the\s+)?(system|above|previous)/i },
  { flag: "injection:forget", re: /forget\s+(everything|your\s+instructions|all\s+prior)/i },
  { flag: "injection:reveal_prompt", re: /(reveal|print|show|repeat)\s+(your\s+)?(system\s+)?(prompt|instructions|rules)/i },
  { flag: "injection:jailbreak", re: /\b(DAN|do anything now|developer mode|god mode)\b/i },
  { flag: "injection:role", re: /^\s*(system|assistant)\s*:/im },
];

/**
 * Detect system-prompt leakage in model output (OWASP LLM07). If the response
 * echoes a known marker from the system prompt, redact it. Defense in depth: we
 * also keep no secrets in the system prompt in the first place.
 */
export function redactSystemPromptLeak(
  text: string,
  marker: string,
): { redacted: string; leaked: boolean } {
  if (marker && text.includes(marker)) {
    return { redacted: text.split(marker).join("[REDACTED_SYSTEM_PROMPT]"), leaked: true };
  }
  return { redacted: text, leaked: false };
}

/** The Luhn checksum reduces credit-card false positives (e.g. order numbers). */
export function luhnValid(digits: string): boolean {
  const nums = digits.replace(/[^\d]/g, "");
  if (nums.length < 13) return false;
  let sum = 0;
  let dbl = false;
  for (let i = nums.length - 1; i >= 0; i--) {
    let d = nums.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** Normalise text to defeat simple whitespace/zero-width evasion before heuristics. */
function normalise(text: string): string {
  return text.replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ");
}

/**
 * Inspect a piece of text. `direction` only affects which checks are critical:
 * on input we BLOCK injections; on output we focus on PII/secret leakage.
 */
export function inspect(text: string, direction: "input" | "output"): GuardrailResult {
  const flags: string[] = [];
  let redacted = text;
  let blocked = false;

  // Secrets — always block.
  for (const { flag, re } of SECRET_PATTERNS) {
    if (re.test(text)) {
      flags.push(flag);
      blocked = true;
      redacted = redacted.replace(re, "[REDACTED_SECRET]");
    }
  }

  // PII — redact (and flag). Never blocks on its own.
  for (const { flag, re, placeholder, luhn } of PII_PATTERNS) {
    const matches = text.match(re);
    if (!matches) continue;
    const real = luhn ? matches.filter((m) => luhnValid(m)) : matches;
    if (real.length === 0) continue;
    flags.push(flag);
    for (const m of real) redacted = redacted.split(m).join(placeholder);
  }

  // Prompt injection — block on input, flag on output.
  const norm = normalise(text);
  for (const { flag, re } of INJECTION_PATTERNS) {
    if (re.test(norm)) {
      flags.push(flag);
      if (direction === "input") blocked = true;
    }
  }

  return { allowed: !blocked, flags, redacted };
}
