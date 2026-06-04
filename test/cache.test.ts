import { describe, expect, test } from "bun:test";
import { cacheKey, getCached, putCached } from "../src/cache";
import type { KvLike } from "../src/ratelimit";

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

describe("cacheKey", () => {
  test("is deterministic and prefixed", async () => {
    const a = await cacheKey("m1", "hello");
    const b = await cacheKey("m1", "hello");
    expect(a).toBe(b);
    expect(a.startsWith("cache:")).toBe(true);
  });
  test("differs by model and prompt", async () => {
    expect(await cacheKey("m1", "hello")).not.toBe(await cacheKey("m2", "hello"));
    expect(await cacheKey("m1", "hello")).not.toBe(await cacheKey("m1", "world"));
  });
});

describe("get/putCached", () => {
  test("round-trips a response", async () => {
    const kv = fakeKv();
    expect(await getCached(kv, "m1", "p")).toBeNull();
    await putCached(kv, "m1", "p", "the answer");
    expect(await getCached(kv, "m1", "p")).toBe("the answer");
  });
});
