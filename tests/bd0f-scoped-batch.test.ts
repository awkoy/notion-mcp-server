import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { register } from "../src/operations/registry.js";
import { dispatch } from "../src/dispatch/index.js";

let reads = 0;
beforeAll(() => {
  register({
    name: "get_page_markdown", access: "read", domain: "pages", batchable: true,
    description: "isolated offline fake read", schema: z.object({
      page_id: z.string(), heading: z.string().optional(),
    }),
    example: { page_id: "p" },
    handler: async ({ page_id }) => {
      reads++;
      return { ok: true, data: { page_id } };
    },
  });
});

describe("scoped Markdown batch isolation", () => {
  it("rejects scoped and mixed batches before any Notion read", async () => {
    for (const items of [
      [{ page_id: "one", heading: "Decision" }],
      [{ page_id: "one" }, { page_id: "two", heading: "Decision" }],
      [{ page_id: "one", heading: "Decision" }, { page_id: "two" }],
    ]) {
      reads = 0;
      const result = await dispatch("get_page_markdown", { items });
      expect(result).toMatchObject({ ok: false, error: { code: "not_batchable" } });
      expect(reads).toBe(0);
    }
  });

  it("retains ordinary unscoped batching and single scoped reads", async () => {
    reads = 0;
    const normal = await dispatch("get_page_markdown", {
      items: [{ page_id: "one" }, { page_id: "two" }],
    });
    expect(normal).toMatchObject({ ok: true, summary: { succeeded: 2, failed: 0 } });
    expect(reads).toBe(2);
    const scoped = await dispatch("get_page_markdown", { page_id: "three", heading: "Decision" });
    expect(scoped).toMatchObject({ ok: true, data: { page_id: "three" } });
    expect(reads).toBe(3);
  });
});
