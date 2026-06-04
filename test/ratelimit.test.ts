import { describe, expect, test } from "bun:test";
import { checkRate, windowKey, type KvLike } from "../src/ratelimit";

/** In-memory KV double for tests. */
function fakeKv(): KvLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(k) {
      return store.get(k) ?? null;
    },
    async put(k, v) {
      store.set(k, v);
    },
  };
}

describe("windowKey", () => {
  test("buckets to the minute", () => {
    expect(windowKey("t1", 0)).toBe("rl:t1:0");
    expect(windowKey("t1", 59_999)).toBe("rl:t1:0");
    expect(windowKey("t1", 60_000)).toBe("rl:t1:1");
  });
});

describe("checkRate", () => {
  test("allows up to the limit then rejects", async () => {
    const kv = fakeKv();
    const now = 1_000;
    const limit = 3;
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await checkRate(kv, "t1", limit, now));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3].count).toBe(4);
  });

  test("resets in a new window", async () => {
    const kv = fakeKv();
    await checkRate(kv, "t1", 1, 1_000);
    const next = await checkRate(kv, "t1", 1, 61_000);
    expect(next.allowed).toBe(true);
    expect(next.count).toBe(1);
  });
});
