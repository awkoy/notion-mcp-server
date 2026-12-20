import { describe, it, expect, beforeAll } from "vitest";
import { z } from "zod";
import { register } from "../src/operations/registry.js";
import type { OperationName, OperationDef } from "../src/operations/types.js";
import { dispatch, _internal } from "../src/dispatch/index.js";

// Register fake operations under names from the union so dispatch can find them.
// We use names that are reserved in the union but have no real handler conflict
// because we never import the real operations/index.js in this test file.

const FAKE_OP = "get_user" as OperationName; // reused name, no real op loaded here
const FAKE_BATCH_OP = "set_page_title" as OperationName;
const FAKE_NON_BATCH_OP = "search_pages" as OperationName;

const tracker: { created: string[]; rolledBack: string[] } = {
  created: [],
  rolledBack: [],
};

beforeAll(() => {
  // Single, validation + handler success
  const SingleSchema = z.object({ id: z.string() });
  const singleDef: OperationDef<z.infer<typeof SingleSchema>, { echo: string }> = {
    name: FAKE_OP,
    description: "fake single op",
    batchable: false,
    access: "read",
    domain: "pages",
    schema: SingleSchema,
    example: { id: "x" },
    handler: async ({ id }) => ({ ok: true, data: { echo: id } }),
  };
  register(singleDef);

  // Batchable with rollback support
  // value 666 makes validation itself throw, standing in for any unexpected
  // throw between taking an idempotency key and caching the result.
  const BatchSchema = z.object({
    value: z.number().refine((v) => {
      if (v === 666) throw new Error("boom");
      return true;
    }),
  });
  const batchDef: OperationDef<z.infer<typeof BatchSchema>, { id: string; value: number }> = {
    name: FAKE_BATCH_OP,
    description: "fake batch op",
    batchable: true,
    access: "write",
    domain: "pages",
    schema: BatchSchema,
    example: { value: 1 },
    rollback: async (data) => {
      const id = (data as { id?: string })?.id;
      // value 13 stands in for an entity Notion refuses to trash.
      if (id === "created-13") throw new Error("cannot trash created-13");
      if (id) tracker.rolledBack.push(id);
    },
    handler: async ({ value }) => {
      if (value < 0) {
        return { ok: false, error: { code: "negative", message: "no negatives" } };
      }
      const id = `created-${value}`;
      tracker.created.push(id);
      return { ok: true, data: { id, value } };
    },
  };
  register(batchDef);

  // Non-batchable op
  const NonBatchSchema = z.object({ q: z.string() });
  const nonBatchDef: OperationDef<z.infer<typeof NonBatchSchema>, unknown> = {
    name: FAKE_NON_BATCH_OP,
    description: "fake non-batch op",
    batchable: false,
    access: "read",
    domain: "pages",
    schema: NonBatchSchema,
    example: { q: "x" },
    handler: async ({ q }) => ({ ok: true, data: { q } }),
  };
  register(nonBatchDef);
});

describe("dispatch — unknown operation", () => {
  it("returns unknown_operation error with available list in fix", async () => {
    const res = await dispatch("nope_not_here", {});
    expect("ok" in res && res.ok).toBe(false);
    const err = (res as any).error;
    expect(err.code).toBe("unknown_operation");
    expect(err.fix).toMatch(/Available/);
  });
});

describe("dispatch — single op", () => {
  it("returns handler output when payload validates", async () => {
    const res = await dispatch(FAKE_OP, { id: "abc" });
    expect(res).toEqual({ ok: true, data: { echo: "abc" } });
  });

  it("returns validation_error envelope with schema + example on bad payload", async () => {
    const res = await dispatch(FAKE_OP, { wrong: "field" });
    expect((res as any).ok).toBe(false);
    const err = (res as any).error;
    expect(err.code).toBe("validation_error");
    expect(err.schema).toBeDefined();
    expect(err.example).toEqual({ id: "x" });
    expect(err.operation).toBe(FAKE_OP);
  });
});

describe("dispatch — batch", () => {
  it("rejects batch on non-batchable op with not_batchable error", async () => {
    const res = await dispatch(FAKE_NON_BATCH_OP, { items: [{ q: "a" }] });
    expect((res as any).ok).toBe(false);
    expect((res as any).error.code).toBe("not_batchable");
  });

  it("returns per-item results with summary on partial success (non-atomic)", async () => {
    const res = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 10 }, { value: -1 }, { value: 5 }],
    });
    expect((res as any).summary).toEqual({ total: 3, succeeded: 2, failed: 1 });
    expect((res as any).ok).toBe(false);
    const results = (res as any).results;
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(results[2].ok).toBe(true);
  });

  it("rolls back created entities in atomic mode when a later item fails", async () => {
    tracker.created.length = 0;
    tracker.rolledBack.length = 0;
    const res = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 100 }, { value: 101 }, { value: -1 }, { value: 102 }],
      atomic: true,
      concurrency: 1,
    });
    expect((res as any).ok).toBe(false);
    const rolledBack = (res as any).rolled_back;
    expect(rolledBack).toBeGreaterThanOrEqual(2);
    expect(tracker.rolledBack).toEqual(
      expect.arrayContaining(["created-100", "created-101"])
    );
    expect((res as any).rollback_failures).toBeUndefined();
    expect((res as any).warnings).toBeUndefined();
  });

  it("names a created item whose rollback failed, and still rolls back the rest", async () => {
    tracker.rolledBack.length = 0;
    const res = (await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 12 }, { value: 13 }, { value: -1 }],
      atomic: true,
    })) as any;
    expect(res.ok).toBe(false);
    expect(res.results[2].error.code).toBe("negative");
    expect(res.rolled_back).toBe(1);
    expect(tracker.rolledBack).toEqual(["created-12"]);
    expect(res.rollback_failures).toEqual([
      { index: 1, id: "created-13", error: { code: "internal_error", message: "cannot trash created-13" } },
    ]);
    expect(res.warnings).toEqual([
      "Rollback failed for 1 item the batch created (index 1, id created-13). It is still in Notion: see rollback_failures, then remove or keep it.",
    ]);
  });

  it("dedupes identical keyed batches without rerunning side effects", async () => {
    const key = `key-${Date.now()}-dedupe`;
    tracker.created.length = 0;
    const first = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 200 }],
      idempotency_key: key,
      concurrency: 1,
    });
    const createdAfterFirst = tracker.created.length;
    expect((first as any).idempotency_receipt).toEqual({ decision: "accepted" });

    const second = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 200 }],
      idempotency_key: key,
      concurrency: 9,
    });
    expect(second).toEqual({
      ...(first as any),
      idempotency_receipt: { decision: "deduplicated", replay_of: "original" },
    });
    expect(tracker.created.length).toBe(createdAfterFirst);
  });

  it("rejects reuse of an idempotency key for different items or atomic mode", async () => {
    const key = `key-${Date.now()}-conflict`;
    await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 201 }],
      idempotency_key: key,
      atomic: false,
    });

    const changedItems = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 202 }],
      idempotency_key: key,
      atomic: false,
    });
    expect((changedItems as any).error.code).toBe("idempotency_conflict");

    const changedAtomic = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 201 }],
      idempotency_key: key,
      atomic: true,
    });
    expect((changedAtomic as any).error.code).toBe("idempotency_conflict");
  });

  it("treats a null idempotency key as no key", async () => {
    const res = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 204 }],
      idempotency_key: null,
    });
    expect((res as any).ok).toBe(true);
    expect((res as any).idempotency_receipt).toBeUndefined();
  });

  it("does not cache a keyed batch in which no item ran", async () => {
    const key = `key-${Date.now()}-invalid`;
    const invalid = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: "not a number" }],
      idempotency_key: key,
    });
    expect((invalid as any).summary.failed).toBe(1);
    // The corrected batch runs under the same key instead of hitting a conflict.
    const corrected = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 205 }],
      idempotency_key: key,
    });
    expect((corrected as any).ok).toBe(true);
    expect((corrected as any).idempotency_receipt).toEqual({ decision: "accepted" });
  });

  it("frees the key when the batch throws", async () => {
    const key = `key-${Date.now()}-throw`;
    await expect(
      dispatch(FAKE_BATCH_OP, { items: [{ value: 666 }], idempotency_key: key })
    ).rejects.toThrow("boom");
    const retry = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 206 }],
      idempotency_key: key,
    });
    expect((retry as any).ok).toBe(true);
  });

  it("rejects an empty idempotency key", async () => {
    const res = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 203 }],
      idempotency_key: "   ",
    });
    expect((res as any).error.code).toBe("invalid_idempotency_key");
  });
});

describe("unknown top-level fields are ignored with a warning, not rejected", () => {
  it("runs the call and names the ignored field and the accepted ones", async () => {
    const res = await dispatch(FAKE_OP, { id: "abc", object: "page" });
    expect(res).toEqual({
      ok: true,
      data: { echo: "abc" },
      warnings: ['Ignored unknown field "object". get_user accepts: id.'],
    });
  });

  it("lists several unknown fields in one warning", async () => {
    const res = await dispatch(FAKE_OP, { id: "abc", a: 1, b: 2 });
    expect((res as { warnings?: string[] }).warnings).toEqual([
      'Ignored unknown fields "a", "b". get_user accepts: id.',
    ]);
  });

  it("adds no warnings key when every field is known", async () => {
    const res = await dispatch(FAKE_OP, { id: "abc" });
    expect(res).not.toHaveProperty("warnings");
  });

  it("warns per batch item and on the envelope", async () => {
    const res = await dispatch(FAKE_BATCH_OP, {
      items: [{ value: 1, extra: true }, { value: 2 }],
      atomic: false,
      parallel: 4,
    });
    const batch = res as {
      ok: boolean;
      warnings?: string[];
      results: { ok: boolean; warnings?: string[] }[];
    };
    expect(batch.ok).toBe(true);
    expect(batch.results[0].warnings).toEqual([
      'Ignored unknown field "extra". set_page_title accepts: value.',
    ]);
    expect(batch.results[1]).not.toHaveProperty("warnings");
    expect(batch.warnings).toEqual([
      'Ignored unknown batch field "parallel". A batch payload accepts: items, atomic, concurrency, idempotency_key.',
    ]);
  });

  it("does not attach warnings to a failed call", async () => {
    const res = await dispatch(FAKE_BATCH_OP, { items: [{ value: -1, extra: true }] });
    const item = (res as { results: Record<string, unknown>[] }).results[0];
    expect(item.ok).toBe(false);
    expect(item).not.toHaveProperty("warnings");
  });

  it("reads the accepted keys through preprocess and optional wrappers, and gives up on loose objects", () => {
    const { acceptedKeys } = _internal;
    expect(acceptedKeys(z.object({ a: z.string(), b: z.number().optional() }))).toEqual(["a", "b"]);
    expect(acceptedKeys(z.preprocess((v) => v, z.object({ page_id: z.string() })))).toEqual(["page_id"]);
    expect(acceptedKeys(z.object({ a: z.string() }).refine(() => true))).toEqual(["a"]);
    expect(acceptedKeys(z.object({ a: z.string() }).optional())).toEqual(["a"]);
    expect(acceptedKeys(z.looseObject({ a: z.string() }))).toBeUndefined();
    expect(acceptedKeys(z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]))).toBeUndefined();
    expect(acceptedKeys(z.string())).toBeUndefined();
  });
});

describe("dispatch — idempotency_key on a single call", () => {
  const RECEIPT_ACCEPTED = { decision: "accepted" };
  const RECEIPT_REPLAYED = { decision: "deduplicated", replay_of: "original" };

  it("runs once and replays the first result for the same key and payload", async () => {
    const key = `single-${Date.now()}-replay`;
    tracker.created.length = 0;
    const first = (await dispatch(FAKE_BATCH_OP, { value: 300, idempotency_key: key })) as any;
    expect(first).toEqual({ ok: true, data: { id: "created-300", value: 300 }, idempotency_receipt: RECEIPT_ACCEPTED });

    const again = (await dispatch(FAKE_BATCH_OP, { idempotency_key: key, value: 300 })) as any;
    expect(again).toEqual({ ok: true, data: { id: "created-300", value: 300 }, idempotency_receipt: RECEIPT_REPLAYED });
    expect(tracker.created).toEqual(["created-300"]);
  });

  it("refuses the same key with another payload, and a second copy while the first runs", async () => {
    const key = `single-${Date.now()}-conflict`;
    tracker.created.length = 0;
    const [one, two] = (await Promise.all([
      dispatch(FAKE_BATCH_OP, { value: 310, idempotency_key: key }),
      dispatch(FAKE_BATCH_OP, { value: 310, idempotency_key: key }),
    ])) as any[];
    expect(one.idempotency_receipt).toEqual(RECEIPT_ACCEPTED);
    expect(two.error.code).toBe("idempotency_in_progress");

    const other = (await dispatch(FAKE_BATCH_OP, { value: 311, idempotency_key: key })) as any;
    expect(other.error.code).toBe("idempotency_conflict");
    expect(other.error.message).toBe("The idempotency key is already bound to a different operation or payload.");
    expect(tracker.created).toEqual(["created-310"]);
  });

  it("keeps an error result too, so the same key never runs the write again", async () => {
    const key = `single-${Date.now()}-error`;
    const first = (await dispatch(FAKE_BATCH_OP, { value: -5, idempotency_key: key })) as any;
    expect(first.error.code).toBe("negative");
    expect(first.idempotency_receipt).toEqual(RECEIPT_ACCEPTED);
    const again = (await dispatch(FAKE_BATCH_OP, { value: -5, idempotency_key: key })) as any;
    expect(again.error.code).toBe("negative");
    expect(again.idempotency_receipt).toEqual(RECEIPT_REPLAYED);
  });

  it("does not take the key when the payload fails validation", async () => {
    const key = `single-${Date.now()}-invalid`;
    const bad = (await dispatch(FAKE_BATCH_OP, { value: "x", idempotency_key: key })) as any;
    expect(bad.ok).toBe(false);
    expect(bad).not.toHaveProperty("idempotency_receipt");
    const fixed = (await dispatch(FAKE_BATCH_OP, { value: 320, idempotency_key: key })) as any;
    expect(fixed.idempotency_receipt).toEqual(RECEIPT_ACCEPTED);
  });

  it("treats a null key as no key and refuses an empty one", async () => {
    const plain = (await dispatch(FAKE_BATCH_OP, { value: 330, idempotency_key: null })) as any;
    expect(plain).toEqual({ ok: true, data: { id: "created-330", value: 330 } });
    const empty = (await dispatch(FAKE_BATCH_OP, { value: 331, idempotency_key: " " })) as any;
    expect(empty.error.code).toBe("invalid_idempotency_key");
  });

  it("ignores the key on a read, with a warning", async () => {
    const res = (await dispatch(FAKE_OP, { id: "r1", idempotency_key: "read-key" })) as any;
    expect(res).toEqual({
      ok: true,
      data: { echo: "r1" },
      warnings: ["Ignored idempotency_key: it applies to write operations, and a read is safe to repeat."],
    });
  });

  it("never replays a batch result for a single call under the same key", async () => {
    const key = `single-${Date.now()}-shape`;
    await dispatch(FAKE_BATCH_OP, { value: 340, idempotency_key: key });
    const batch = (await dispatch(FAKE_BATCH_OP, { items: [{ value: 340 }], idempotency_key: key })) as any;
    expect(batch.error.code).toBe("idempotency_conflict");
  });
});
