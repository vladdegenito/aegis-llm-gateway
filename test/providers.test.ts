import { describe, expect, test } from "bun:test";
import { ModelRouter, MockProvider, withRetry } from "../src/providers";
import type { ChatMessage, LlmCompletion, LlmProvider } from "../src/types";

/** A provider that always throws — to exercise failover. */
class FailingProvider implements LlmProvider {
  constructor(public readonly model: string) {}
  async complete(): Promise<LlmCompletion> {
    throw new Error("upstream down");
  }
}

const msgs: ChatMessage[] = [{ role: "user", content: "hi" }];

describe("ModelRouter", () => {
  test("serves from the primary when it succeeds", async () => {
    const r = new ModelRouter([new MockProvider("primary"), new MockProvider("secondary")]);
    const out = await r.complete(msgs);
    expect(out.model).toBe("primary");
    expect(r.model).toBe("primary");
  });

  test("fails over to the next provider on error", async () => {
    const r = new ModelRouter([new FailingProvider("primary"), new MockProvider("secondary")]);
    const out = await r.complete(msgs);
    expect(out.model).toBe("secondary");
    expect(out.text.length).toBeGreaterThan(0);
  });

  test("throws only when every provider fails", async () => {
    const r = new ModelRouter([new FailingProvider("a"), new FailingProvider("b")]);
    await expect(r.complete(msgs)).rejects.toThrow();
  });
});

describe("withRetry", () => {
  test("succeeds after transient failures", async () => {
    let n = 0;
    const result = await withRetry(async () => {
      if (n++ < 2) throw new Error("transient");
      return "ok";
    }, 3);
    expect(result).toBe("ok");
    expect(n).toBe(3);
  });

  test("rethrows after exhausting retries", async () => {
    await expect(withRetry(async () => {
      throw new Error("always");
    }, 1)).rejects.toThrow("always");
  });
});
