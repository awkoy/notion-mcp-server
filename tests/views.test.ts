import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

type Call = { method: string; args: unknown };
const calls: Call[] = [];

const notionStub = {
  pages: { retrieve: vi.fn(), update: vi.fn() },
  blocks: { children: { append: vi.fn() } },
  databases: { retrieve: vi.fn(), create: vi.fn(), update: vi.fn() },
  dataSources: { retrieve: vi.fn() },
  views: {
    list: vi.fn(),
    retrieve: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    queries: { create: vi.fn(), results: vi.fn(), delete: vi.fn() },
  },
};

vi.mock("../src/services/notion.js", () => ({ getClient: async () => notionStub }));

import { initOperations } from "../src/operations/index.js";
import { dispatch } from "../src/dispatch/index.js";
import { configureOperationAccess } from "../src/operations/access.js";
import { APIResponseError } from "../src/utils/notion-sdk-runtime.js";

beforeAll(async () => {
  await initOperations();
});

beforeEach(() => {
  calls.length = 0;
  const resetAll = (obj: unknown): void => {
    if (typeof obj === "function" && "mockReset" in (obj as object)) {
      (obj as ReturnType<typeof vi.fn>).mockReset();
      return;
    }
    if (obj && typeof obj === "object")
      for (const v of Object.values(obj as Record<string, unknown>)) resetAll(v);
  };
  resetAll(notionStub);
});

// ────────────────────────────────────────────────────────────────────────
// get_view
// ────────────────────────────────────────────────────────────────────────

describe("get_view", () => {
  it("retrieves and slims a view", async () => {
    notionStub.views.retrieve.mockImplementation(async (args) => {
      calls.push({ method: "views.retrieve", args });
      return {
        object: "view",
        id: "v-1",
        name: "In Progress",
        type: "board",
        filter: { x: 1 },
        sorts: [],
        configuration: { huge: "blob" },
      };
    });
    const res = (await dispatch("get_view", { view_id: "v-1" })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ id: "v-1", name: "In Progress", type: "board", filter: { x: 1 } });
    // configuration is omitted unless verbose
    expect(res.data).not.toHaveProperty("configuration");
    expect(calls[0]).toMatchObject({ method: "views.retrieve", args: { view_id: "v-1" } });
  });

  it("returns the full object with verbose:true", async () => {
    notionStub.views.retrieve.mockResolvedValue({
      object: "view",
      id: "v-1",
      name: "X",
      type: "table",
      configuration: { huge: "blob" },
    });
    const res = (await dispatch("get_view", { view_id: "v-1", verbose: true })) as { ok: boolean; data: any };
    expect(res.data).toHaveProperty("configuration");
  });
});

// ────────────────────────────────────────────────────────────────────────
// list_views
// ────────────────────────────────────────────────────────────────────────

describe("list_views", () => {
  it("hydrates view refs to {id,name,type} by default", async () => {
    notionStub.views.list.mockImplementation(async (args) => {
      calls.push({ method: "views.list", args });
      return {
        object: "list",
        results: [
          { object: "view", id: "v-1" },
          { object: "view", id: "v-2" },
        ],
        has_more: false,
        next_cursor: null,
      };
    });
    notionStub.views.retrieve.mockImplementation(async ({ view_id }) => ({
      object: "view",
      id: view_id,
      name: `N-${view_id}`,
      type: "table",
    }));
    const res = (await dispatch("list_views", { database_id: "db-1" })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.results).toEqual([
      { id: "v-1", name: "N-v-1", type: "table" },
      { id: "v-2", name: "N-v-2", type: "table" },
    ]);
    expect(calls[0]).toMatchObject({ method: "views.list", args: { database_id: "db-1" } });
  });

  it("returns raw ids when hydrate:false (no retrieve calls)", async () => {
    notionStub.views.list.mockResolvedValue({
      object: "list",
      results: [{ object: "view", id: "v-9" }],
      has_more: false,
      next_cursor: null,
    });
    const res = (await dispatch("list_views", { database_id: "db-1", hydrate: false })) as {
      ok: boolean;
      data: any;
    };
    expect(res.data.results).toEqual([{ id: "v-9" }]);
    expect(notionStub.views.retrieve).not.toHaveBeenCalled();
  });

  it("rejects when neither database_id nor data_source_id is given", async () => {
    const res = (await dispatch("list_views", {})) as { ok: boolean };
    expect(res.ok).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────────────────
// query_view
// ────────────────────────────────────────────────────────────────────────

describe("query_view", () => {
  it.each([
    { label: "missing", id: undefined },
    { label: "empty", id: "" },
    { label: "whitespace", id: "   " },
  ])("rejects an invalid initial query job ID ($label) before hydration or cleanup", async ({ id }) => {
    notionStub.views.queries.create.mockResolvedValue({
      ...(id === undefined ? {} : { id }),
      results: [{ id: "p-1" }], has_more: true, next_cursor: "c1",
    });
    const response = await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true,
    });
    expect(response).toMatchObject({
      ok: false, error: { code: "view_query_response_incomplete" },
    });
    expect(notionStub.views.queries.results).not.toHaveBeenCalled();
    expect(notionStub.views.queries.delete).not.toHaveBeenCalled();
    expect(notionStub.pages.retrieve).not.toHaveBeenCalled();
  });

  it.each([
    { id: "q-no-rows", has_more: false },
    { id: "q-no-completion", results: [{ id: "p-1" }] },
  ])("rejects malformed upstream query metadata instead of claiming completeness: %j", async (first) => {
    notionStub.views.queries.create.mockResolvedValue(first);
    const response = await dispatch("query_view", { view_id: "v-1", hydrate: false });
    expect(response).toMatchObject({
      ok: false,
      error: { code: "view_query_response_incomplete" },
    });
    expect(notionStub.views.queries.delete).toHaveBeenCalledWith({
      view_id: "v-1", query_id: first.id,
    });
  });

  it.each(["initial", "later"])(
    "flags missing continuation cursor on %s page without falsely claiming completeness",
    async (stage) => {
      notionStub.views.queries.create.mockResolvedValue({
        id: "q-no-cursor", results: [{ id: "p-1" }], has_more: true,
        next_cursor: stage === "later" ? "c1" : null,
      });
      if (stage === "later") {
        notionStub.views.queries.results.mockResolvedValue({
          id: "q-no-cursor", results: [{ id: "p-2" }], has_more: true,
          next_cursor: "   ",
        });
      }
      const response = await dispatch("query_view", {
        view_id: "v-1", hydrate: false, paginate: true,
      });
      expect(response).toMatchObject({ ok: true, data: {
        truncated: true, incomplete: true,
        incomplete_reasons: ["missing_cursor"],
        continuation_available: false,
      } });
      expect(notionStub.views.queries.results).toHaveBeenCalledTimes(stage === "later" ? 1 : 0);
      expect(notionStub.views.queries.delete).toHaveBeenCalledTimes(1);
    }
  );

  it("stops a repeated cursor even if empty pages never advance the row count", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      id: "q-repeat", results: [], has_more: true, next_cursor: "c1",
    });
    notionStub.views.queries.results.mockResolvedValue({
      id: "q-repeat", results: [], has_more: true, next_cursor: "c1",
    });
    const response = await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true,
    });
    expect(response).toMatchObject({ ok: true, data: {
      results: [], truncated: true, incomplete: true,
      incomplete_reasons: ["repeated_cursor"], pages_walked: 2,
      continuation_available: false,
    } });
    expect(notionStub.views.queries.results).toHaveBeenCalledTimes(1);
    expect(notionStub.views.queries.delete).toHaveBeenCalledTimes(1);
  });

  it("bounds a stream of distinct cursors with no rows", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      id: "q-empty", results: [], has_more: true, next_cursor: "c0",
    });
    let sequence = 0;
    notionStub.views.queries.results.mockImplementation(async () => ({
      id: "q-empty", results: [], has_more: true, next_cursor: `c${++sequence}`,
    }));
    const response = await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true,
    });
    expect(response).toMatchObject({ ok: true, data: {
      results: [], truncated: true, incomplete: true,
      incomplete_reasons: ["page_walk_limit"], pages_walked: 1000,
      continuation_available: false,
    } });
    expect(notionStub.views.queries.results).toHaveBeenCalledTimes(999);
    expect(notionStub.views.queries.delete).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed follow-up pages while still deleting the server-side query", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      id: "q-later-missing", results: [{ id: "p-1" }],
      has_more: true, next_cursor: "c1",
    });
    notionStub.views.queries.results.mockResolvedValue({
      id: "q-later-missing", results: [{ id: "p-2" }],
      // has_more missing: this must not be silently treated as terminal.
    });
    const response = await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true,
    });
    expect(response).toMatchObject({
      ok: false, error: { code: "view_query_response_incomplete" },
    });
    expect(notionStub.views.queries.delete).toHaveBeenCalledWith({
      view_id: "v-1", query_id: "q-later-missing",
    });
  });

  it("creates a query and hydrates first-page ids to rows", async () => {
    notionStub.views.queries.create.mockImplementation(async (args) => {
      calls.push({ method: "views.queries.create", args });
      return {
        object: "view_query",
        id: "q-1",
        view_id: "v-1",
        total_count: 2,
        results: [{ id: "p-1" }, { id: "p-2" }],
        has_more: false,
        next_cursor: null,
      };
    });
    notionStub.pages.retrieve.mockImplementation(async ({ page_id }) => ({
      object: "page",
      id: page_id,
      properties: { Name: { type: "title", title: [{ plain_text: `T-${page_id}` }] } },
      url: `https://n/${page_id}`,
      parent: { type: "database_id", database_id: "db" },
    }));
    const res = (await dispatch("query_view", { view_id: "v-1" })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.total_count).toBe(2);
    expect(res.data.results).toHaveLength(2);
    expect(res.data.results[0]).toMatchObject({ id: "p-1", title: "T-p-1" });
    expect(calls[0]).toMatchObject({ method: "views.queries.create", args: { view_id: "v-1" } });
  });

  it("does not expose a dead cursor after one-shot query cleanup", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-one-shot", view_id: "v-1",
      total_count: 3, results: [{ id: "p-1" }],
      has_more: true, next_cursor: "c-dead",
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.results).toEqual([{ id: "p-1" }]);
    expect(res.data.truncated).toBe(true);
    expect(res.data.has_more).toBe(true); // informational: upstream rows remain
    expect(res.data.continuation_available).toBe(false);
    expect(res.data).not.toHaveProperty("next_cursor");
    expect(notionStub.views.queries.delete).toHaveBeenCalledWith({
      view_id: "v-1", query_id: "q-one-shot",
    });
  });

  it("marks first-page incomplete without a reusable cursor", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-incomplete", view_id: "v-1",
      results: [{ id: "p-1" }], has_more: false, next_cursor: null,
      request_status: { type: "incomplete", incomplete_reason: "query_result_limit_reached" },
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false,
    })) as { ok: boolean; data: any };
    expect(res.data.truncated).toBe(true);
    expect(res.data.incomplete).toBe(true);
    expect(res.data.incomplete_reason).toBe("query_result_limit_reached");
    expect(res.data).not.toHaveProperty("next_cursor");
  });

  it("returns ids only when hydrate:false (no page retrieves)", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query",
      id: "q-2",
      view_id: "v-1",
      total_count: 1,
      results: [{ id: "p-9" }],
      has_more: false,
      next_cursor: null,
    });
    const res = (await dispatch("query_view", { view_id: "v-1", hydrate: false })) as {
      ok: boolean;
      data: any;
    };
    expect(res.data.results).toEqual([{ id: "p-9" }]);
    expect(notionStub.pages.retrieve).not.toHaveBeenCalled();
  });

  it("surfaces truncated when request_status is incomplete", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query",
      id: "q-3",
      view_id: "v-1",
      total_count: 5000,
      results: [{ id: "p-1" }],
      has_more: true,
      next_cursor: "c1",
      request_status: { type: "incomplete", incomplete_reason: "query_result_limit_reached" },
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1",
      hydrate: false,
      paginate: true,
      page_limit: 1,
    })) as { ok: boolean; data: any };
    expect(res.data.truncated).toBe(true);
  });

  it("walks pages when paginate:true", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query",
      id: "q-4",
      view_id: "v-1",
      total_count: 3,
      results: [{ id: "p-1" }],
      has_more: true,
      next_cursor: "c1",
    });
    notionStub.views.queries.results.mockResolvedValue({
      object: "view_query",
      id: "q-4",
      view_id: "v-1",
      results: [{ id: "p-2" }, { id: "p-3" }],
      has_more: false,
      next_cursor: null,
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1",
      hydrate: false,
      paginate: true,
    })) as { ok: boolean; data: any };
    expect(res.data.results).toEqual([{ id: "p-1" }, { id: "p-2" }, { id: "p-3" }]);
    expect(res.data.pages_walked).toBe(2);
    expect(notionStub.views.queries.delete).toHaveBeenCalled();
  });

  it("preserves distinct incomplete reasons across paginated response pages", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-reasons", view_id: "v-1", total_count: 2,
      results: [{ id: "p-1" }], has_more: true, next_cursor: "c1",
      request_status: { type: "incomplete", incomplete_reason: "query_result_limit_reached" },
    });
    notionStub.views.queries.results.mockResolvedValue({
      object: "view_query", id: "q-reasons", view_id: "v-1",
      results: [{ id: "p-2" }], has_more: false, next_cursor: null,
      request_status: { type: "incomplete", incomplete_reason: "provider_timeout" },
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.truncated).toBe(true);
    expect(res.data.incomplete).toBe(true);
    expect(res.data.incomplete_reasons).toEqual([
      "query_result_limit_reached", "provider_timeout",
    ]);
    expect(res.data.continuation_available).toBe(false);
  });

  it("marks truncated when page_limit cuts a terminal response page", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-limit", view_id: "v-1",
      total_count: 3,
      results: [{ id: "p-1" }, { id: "p-2" }, { id: "p-3" }],
      has_more: false, next_cursor: null,
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true, page_limit: 2,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.results).toEqual([{ id: "p-1" }, { id: "p-2" }]);
    expect(res.data.truncated).toBe(true);
    expect(res.data.incomplete).toBeUndefined(); // caller limit alone is not provider incompleteness
  });

  it("does not mark an exact-limit terminal page as truncated", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-exact", view_id: "v-1", total_count: 2,
      results: [{ id: "p-1" }, { id: "p-2" }],
      has_more: false, next_cursor: null,
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true, page_limit: 2,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.truncated).toBe(false);
    expect(notionStub.views.queries.create).toHaveBeenCalledWith({
      view_id: "v-1", page_size: 2,
    });
  });

  it("marks pagination incomplete when Notion reports more without a cursor", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-no-cursor", view_id: "v-1",
      results: [{ id: "p-1" }], has_more: true, next_cursor: null,
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true, page_limit: 10,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.results).toEqual([{ id: "p-1" }]);
    expect(res.data.truncated).toBe(true);
    expect(notionStub.views.queries.results).not.toHaveBeenCalled();
  });

  it("terminates after a later page reports has_more without a cursor", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-later-no-cursor", view_id: "v-1",
      results: [{ id: "p-1" }], has_more: true, next_cursor: "first-cursor",
    });
    notionStub.views.queries.results.mockResolvedValue({
      object: "view_query", id: "q-later-no-cursor", view_id: "v-1",
      results: [{ id: "p-2" }], has_more: true, next_cursor: null,
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true, page_limit: 10,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.results).toEqual([{ id: "p-1" }, { id: "p-2" }]);
    expect(res.data.truncated).toBe(true);
    expect(res.data.continuation_available).toBe(false);
    expect(notionStub.views.queries.results).toHaveBeenCalledTimes(1);
    expect(notionStub.views.queries.delete).toHaveBeenCalledWith({
      view_id: "v-1", query_id: "q-later-no-cursor",
    });
  });

  it("caps cross-page oversupply at the caller row limit", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-cross-cap", view_id: "v-1",
      results: [{ id: "p-1" }, { id: "p-2" }],
      has_more: true, next_cursor: "next",
    });
    notionStub.views.queries.results.mockResolvedValue({
      object: "view_query", id: "q-cross-cap", view_id: "v-1",
      results: [{ id: "p-3" }, { id: "p-4" }, { id: "p-5" }],
      has_more: false, next_cursor: null,
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true, page_limit: 4,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data.results).toEqual(["p-1", "p-2", "p-3", "p-4"].map((id) => ({ id })));
    expect(res.data.truncated).toBe(true);
    expect(res.data.incomplete).toBeUndefined();
    expect(notionStub.views.queries.results).toHaveBeenCalledWith({
      view_id: "v-1", query_id: "q-cross-cap",
      start_cursor: "next", page_size: 2,
    });
  });

  it("preserves the original provider error when cleanup also fails", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-double-fail", view_id: "v-1",
      results: [{ id: "p-1" }], has_more: true, next_cursor: "c1",
    });
    notionStub.views.queries.results.mockRejectedValue(new Error("distinct-followup-error"));
    notionStub.views.queries.delete.mockRejectedValue(new Error("distinct-cleanup-error"));
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true,
    })) as { ok: boolean; error?: { message: string } };
    expect(res.ok).toBe(false);
    expect(res.error?.message).toContain("distinct-followup-error");
    expect(res.error?.message).not.toContain("distinct-cleanup-error");
    expect(notionStub.views.queries.delete).toHaveBeenCalledTimes(1);
  });

  it("cleans up the query job for non-paginated reads", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-clean", view_id: "v-1",
      results: [{ id: "p-1" }], has_more: false, next_cursor: null,
    });
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false,
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(notionStub.views.queries.delete).toHaveBeenCalledWith({
      view_id: "v-1", query_id: "q-clean",
    });
  });

  it("rejects fractional page limits before creating a query job", async () => {
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true, page_limit: 2.5,
    })) as { ok: boolean };
    expect(res.ok).toBe(false);
    expect(notionStub.views.queries.create).not.toHaveBeenCalled();
  });

  it("cleans up an open query job when a pagination request fails", async () => {
    notionStub.views.queries.create.mockResolvedValue({
      object: "view_query", id: "q-fail", view_id: "v-1",
      results: [{ id: "p-1" }], has_more: true, next_cursor: "c1",
    });
    notionStub.views.queries.results.mockRejectedValue(new Error("upstream failure"));
    const res = (await dispatch("query_view", {
      view_id: "v-1", hydrate: false, paginate: true,
    })) as { ok: boolean };
    expect(res.ok).toBe(false);
    expect(notionStub.views.queries.delete).toHaveBeenCalledWith({
      view_id: "v-1", query_id: "q-fail",
    });
  });

  describe("rows whose relation or people lists may be cut", () => {
    const refs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r-${i}` }));
    const rowPage = (page_id: string) => ({
      object: "page",
      id: page_id,
      properties: {
        Name: { id: "title", type: "title", title: [{ plain_text: page_id }] },
        Tasks:
          page_id === "p-cut"
            ? { id: "t", type: "relation", relation: refs(25), has_more: true }
            : { id: "t", type: "relation", relation: refs(2), has_more: false },
      },
      url: `https://n/${page_id}`,
      parent: { type: "data_source_id", data_source_id: "ds" },
    });

    beforeEach(() => {
      notionStub.pages.retrieve.mockImplementation(async ({ page_id }) => rowPage(page_id));
    });

    it("warns about them on the first page", async () => {
      notionStub.views.queries.create.mockResolvedValue({
        object: "view_query",
        id: "q-5",
        view_id: "v-1",
        results: [{ id: "p-cut" }, { id: "p-whole" }],
        has_more: false,
        next_cursor: null,
      });
      const res = (await dispatch("query_view", { view_id: "v-1" })) as { ok: boolean; data: any; warnings?: string[] };
      expect(res.ok).toBe(true);
      expect(res.data.results[0].truncated_properties).toEqual(["Tasks"]);
      expect(res.data.results[1]).not.toHaveProperty("truncated_properties");
      expect(res.warnings).toEqual([expect.stringContaining('1 row(s) may hold more relation or people values')]);
      expect(res.warnings?.[0]).toContain('"Tasks"');
    });

    it("warns about them when paginate:true", async () => {
      notionStub.views.queries.create.mockResolvedValue({
        object: "view_query",
        id: "q-6",
        view_id: "v-1",
        results: [{ id: "p-whole" }],
        has_more: true,
        next_cursor: "c1",
      });
      notionStub.views.queries.results.mockResolvedValue({
        object: "view_query",
        id: "q-6",
        view_id: "v-1",
        results: [{ id: "p-cut" }],
        has_more: false,
        next_cursor: null,
      });
      const res = (await dispatch("query_view", { view_id: "v-1", paginate: true })) as {
        ok: boolean;
        data: any;
        warnings?: string[];
      };
      expect(res.data.results.map((r: any) => r.id)).toEqual(["p-whole", "p-cut"]);
      expect(res.warnings).toEqual([expect.stringContaining('1 row(s) may hold more relation or people values')]);
    });

    it("adds no warning when every list is whole", async () => {
      notionStub.views.queries.create.mockResolvedValue({
        object: "view_query",
        id: "q-7",
        view_id: "v-1",
        results: [{ id: "p-whole" }],
        has_more: false,
        next_cursor: null,
      });
      const res = (await dispatch("query_view", { view_id: "v-1" })) as { ok: boolean; warnings?: string[] };
      expect(res.ok).toBe(true);
      expect(res.warnings ?? []).toEqual([]);
    });
  });
});

// ────────────────────────────────────────────────────────────────────────
// create_view
// ────────────────────────────────────────────────────────────────────────

describe("create_view", () => {
  it("creates a table view, resolving database_id from data_source_id and compiling where", async () => {
    notionStub.dataSources.retrieve.mockResolvedValue({
      object: "data_source",
      id: "ds-1",
      parent: { type: "database_id", database_id: "db-parent" },
      properties: { Status: { id: "status-id", type: "status" } },
    });
    notionStub.views.create.mockImplementation(async (args) => {
      calls.push({ method: "views.create", args });
      return { object: "view", id: "v-new", name: "Open", type: "table" };
    });
    const res = (await dispatch("create_view", {
      data_source_id: "ds-1",
      name: "Open",
      type: "table",
      where: { Status: "Open" },
    })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ id: "v-new", name: "Open", type: "table" });
    const call = calls[0].args as Record<string, unknown>;
    // createView requires BOTH data_source_id and database_id in the body.
    expect(call).toMatchObject({
      data_source_id: "ds-1",
      database_id: "db-parent",
      name: "Open",
      type: "table",
    });
    expect(call).toHaveProperty("filter", {
      property: "Status", status: { equals: "Open" },
    });
    expect(notionStub.dataSources.retrieve).toHaveBeenCalledWith({ data_source_id: "ds-1" });
  });

  it.each([{ postion: { type: "after_block", block_id: "b-1" } },
           { show_data_source_titles: false }])("rejects unknown linked-create fields before mutation: %j", async (extra) => {
    const res = await dispatch("create_view", {
      data_source_id: "ds-1", name: "Linked", type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" }, ...extra },
    });
    expect(res.ok).toBe(false);
    expect(notionStub.views.create).not.toHaveBeenCalled();
  });

  it.each([undefined, false, true])(
    "forwards linked-database title visibility %s without changing ordinary create semantics",
    async (visibility) => {
      notionStub.views.create.mockResolvedValue({ object: "view", id: "v-linked", type: "table", name: "Linked" });
      const create_database = {
        parent: { type: "page_id", page_id: "p-1" },
        ...(visibility === undefined ? {} : { show_data_source_title: visibility }),
      };
      const res = await dispatch("create_view", {
        data_source_id: "ds-1", name: "Linked", type: "table", create_database,
      });
      expect(res).toMatchObject({ ok: true, data: { id: "v-linked" } });
      expect(notionStub.views.create).toHaveBeenCalledTimes(1);
      const body = notionStub.views.create.mock.calls[0][0] as { create_database: Record<string, unknown> };
      if (visibility === undefined) expect(body.create_database).not.toHaveProperty("show_data_source_title");
      else expect(body.create_database).toHaveProperty("show_data_source_title", visibility);
    },
  );

  it("holds null linked create response without retry", async () => {
    notionStub.views.create.mockResolvedValueOnce(null);
    const res = await dispatch("create_view", {
      data_source_id: "ds-1", name: "Linked", type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" } },
    });
    expect(res).toMatchObject({ ok: false, error: {
      code: "linked_database_outcome_unknown",
      fix: expect.stringContaining("Do not retry"),
    } });
    expect(notionStub.views.create).toHaveBeenCalledTimes(1);
  });
  it("does not accept linked creation without a verified view identity", async () => {
    notionStub.views.create.mockResolvedValueOnce({
      object: "view", type: "table", name: "Linked",
    });
    const res = await dispatch("create_view", {
      data_source_id: "ds-1", name: "Linked", type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" } },
    });
    expect(res).toMatchObject({
      ok: false,
      error: { code: "linked_database_outcome_unknown" },
    });
    expect(notionStub.views.create).toHaveBeenCalledTimes(1);
  });

  it("holds an ambiguous linked-database creation without pretending it is safe to replay", async () => {
    notionStub.views.create.mockRejectedValueOnce(new Error("socket closed after write"));
    const res = await dispatch("create_view", {
      data_source_id: "ds-1", name: "Linked", type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" } },
    });
    expect(res).toMatchObject({
      ok: false,
      error: {
        code: "linked_database_outcome_unknown",
        message: expect.stringContaining("p-1"),
        fix: expect.stringContaining("Do not retry"),
      },
    });
    expect(notionStub.views.create).toHaveBeenCalledTimes(1);
  });

  it("returns the database parent of a newly created linked view in slim mode", async () => {
    notionStub.views.create.mockResolvedValue({
      object: "view", id: "v-linked", name: "Linked", type: "table",
      parent: { type: "database_id", database_id: "db-linked" },
    });
    const res = await dispatch("create_view", {
      data_source_id: "ds-1", name: "Linked", type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" } },
    });
    expect(res).toMatchObject({
      ok: true, data: { id: "v-linked",
        parent: { type: "database_id", database_id: "db-linked" } },
    });
    expect(notionStub.views.create).toHaveBeenCalledTimes(1);
  });

  it("rejects linked database creation when only view operations are allowed", async () => {
    const previousAllowed = process.env.NOTION_ALLOWED_OPERATIONS;
    try {
      process.env.NOTION_ALLOWED_OPERATIONS = "views";
      configureOperationAccess();
      const res = await dispatch("create_view", {
        data_source_id: "ds-1", name: "Linked", type: "table",
        create_database: { parent: { type: "page_id", page_id: "p-1" } },
      });
      expect(res).toMatchObject({ ok: false, error: { code: "operation_not_allowed" } });
      expect(notionStub.views.create).not.toHaveBeenCalled();
    } finally {
      if (previousAllowed === undefined) delete process.env.NOTION_ALLOWED_OPERATIONS;
      else process.env.NOTION_ALLOWED_OPERATIONS = previousAllowed;
      configureOperationAccess();
    }
  });

  it("refuses atomic batches containing linked databases before any writes", async () => {
    const res = await dispatch("create_view", {
      atomic: true,
      items: [
        { data_source_id: "ds-1", name: "Linked", type: "table",
          create_database: { parent: { type: "page_id", page_id: "p-1" } } },
        { data_source_id: "ds-1", name: "Other", type: "table" },
      ],
    });
    expect(res).toMatchObject({
      ok: false, error: { code: "atomic_linked_database_unsupported" },
    });
    expect(notionStub.views.create).not.toHaveBeenCalled();
  });

  it("rejects a calendar view without required configuration", async () => {
    const res = (await dispatch("create_view", {
      data_source_id: "ds-1",
      name: "Cal",
      type: "calendar",
    })) as { ok: boolean; error: any };
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("missing_view_config");
    expect(notionStub.views.create).not.toHaveBeenCalled();
  });

  it("resolves a single-source database_id", async () => {
    notionStub.databases.retrieve.mockResolvedValue({
      object: "database", title: [],
      id: "db-1",
      data_sources: [{ id: "ds-only", name: "S" }],
    });
    notionStub.views.create.mockImplementation(async (args) => {
      calls.push({ method: "views.create", args });
      return { object: "view", id: "v-x", name: "T", type: "table" };
    });
    await dispatch("create_view", { database_id: "db-1", name: "T", type: "table" });
    expect(calls[0].args as Record<string, unknown>).toMatchObject({
      data_source_id: "ds-only",
      database_id: "db-1",
    });
  });

  it("rejects when both where and filter are passed", async () => {
    const res = (await dispatch("create_view", {
      data_source_id: "ds-1",
      name: "X",
      type: "table",
      where: { Status: "Open" },
      filter: { property: "Status", status: { equals: "Open" } },
    })) as { ok: boolean; error: any };
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("filter_conflict");
  });
});

// ────────────────────────────────────────────────────────────────────────
// update_view
// ────────────────────────────────────────────────────────────────────────

describe("update_view", () => {
  it("updates name and compiles where", async () => {
    notionStub.views.update.mockImplementation(async (args) => {
      calls.push({ method: "views.update", args });
      return { object: "view", id: "v-1", name: "Renamed", type: "table" };
    });
    const res = (await dispatch("update_view", {
      view_id: "v-1",
      name: "Renamed",
      where: { Status: "Done" },
    })) as { ok: boolean };
    expect(res.ok).toBe(true);
    const call = calls[0].args as Record<string, unknown>;
    expect(call).toMatchObject({ view_id: "v-1", name: "Renamed" });
    expect(call).toHaveProperty("filter");
  });

  it("clears filter when clear includes 'filter'", async () => {
    notionStub.views.update.mockImplementation(async (args) => {
      calls.push({ method: "views.update", args });
      return { object: "view", id: "v-1", name: "X", type: "table" };
    });
    await dispatch("update_view", { view_id: "v-1", clear: ["filter"] });
    expect((calls[0].args as Record<string, unknown>).filter).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────────
// delete_view
// ────────────────────────────────────────────────────────────────────────

describe("delete_view", () => {
  it("deletes a view by id", async () => {
    notionStub.views.delete.mockImplementation(async (args) => {
      calls.push({ method: "views.delete", args });
      return { object: "view", id: "v-1", deleted: true };
    });
    const res = (await dispatch("delete_view", { view_id: "v-1" })) as { ok: boolean; data: any };
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ id: "v-1", deleted: true });
    expect(calls[0]).toMatchObject({ method: "views.delete", args: { view_id: "v-1" } });
  });
});

// ────────────────────────────────────────────────────────────────────────
// linked database creation & view positioning
// ────────────────────────────────────────────────────────────────────────

describe("linked databases, view positioning, and data source title visibility", () => {
  it("creates a native linked database block via create_database without database_id", async () => {
    notionStub.views.create.mockImplementation(async (args) => {
      calls.push({ method: "views.create", args });
      return { object: "view", id: "v-linked", name: "Linked Tasks", type: "table" };
    });
    const res = await dispatch("create_view", {
      data_source_id: "ds-canonical",
      name: "Linked Tasks",
      type: "table",
      create_database: {
        parent: { type: "page_id", page_id: "p-dashboard" },
        position: { type: "after_block", block_id: "blk-anchor" },
        show_data_source_title: false,
      },
    });
    expect(res).toMatchObject({ ok: true, data: { id: "v-linked", name: "Linked Tasks", type: "table" } });
    expect(notionStub.databases.retrieve).not.toHaveBeenCalled();
    expect(calls[0].args).toMatchObject({
      data_source_id: "ds-canonical",
      name: "Linked Tasks",
      type: "table",
      create_database: {
        parent: { type: "page_id", page_id: "p-dashboard" },
        position: { type: "after_block", block_id: "blk-anchor" },
        show_data_source_title: false,
      },
    });
    expect(calls[0].args).not.toHaveProperty("database_id");
  });

  it("supports view tab positioning (start, end, after_view) on existing databases", async () => {
    notionStub.views.create.mockImplementation(async (args) => {
      calls.push({ method: "views.create", args });
      return { object: "view", id: "v-pos", name: "Positioned", type: "list" };
    });
    const res = await dispatch("create_view", {
      database_id: "db-1",
      data_source_id: "ds-1",
      name: "Positioned",
      type: "list",
      position: { type: "after_view", view_id: "v-prev" },
    });
    expect(res).toMatchObject({ ok: true });
    expect(calls[0].args).toMatchObject({
      database_id: "db-1",
      data_source_id: "ds-1",
      position: { type: "after_view", view_id: "v-prev" },
    });
  });

  it("rejects conflicting create_database + database_id and invalid position targets", async () => {
    const conflict = await dispatch("create_view", {
      data_source_id: "ds-1",
      database_id: "db-1",
      name: "Bad",
      type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" } },
    });
    expect(conflict).toMatchObject({ ok: false, error: { code: "invalid_linked_database_target" } });

    const badPos = await dispatch("create_view", {
      data_source_id: "ds-1",
      name: "Bad Pos",
      type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" } },
      position: { type: "start" },
    });
    expect(badPos).toMatchObject({ ok: false, error: { code: "invalid_view_position" } });
    expect(notionStub.views.create).not.toHaveBeenCalled();
  });

  it("rejects linked create with Dashboard placement before any Notion read or page write", async () => {
    const result = await dispatch("create_view", {
      data_source_id: "ds-1",
      name: "Must Not Be Created",
      type: "table",
      create_database: { parent: { type: "page_id", page_id: "p-1" } },
      placement: { type: "new_row" },
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid_linked_database_placement" },
    });
    expect(notionStub.views.create).not.toHaveBeenCalled();
    expect(notionStub.views.retrieve).not.toHaveBeenCalled();
    expect(notionStub.dataSources.retrieve).not.toHaveBeenCalled();
    expect(notionStub.databases.retrieve).not.toHaveBeenCalled();
    expect(notionStub.pages.retrieve).not.toHaveBeenCalled();
    expect(notionStub.pages.update).not.toHaveBeenCalled();
    expect(notionStub.blocks.children.append).not.toHaveBeenCalled();
  });

  it("passes and slims show_data_source_title on create_database and update_database", async () => {
    notionStub.databases.create.mockResolvedValue({
      object: "database",
      id: "db-new",
      url: "https://notion.so/db-new",
      title: [{ type: "text", plain_text: "Cases", annotations: {}, href: null }],
      description: [],
      parent: { type: "page_id", page_id: "p-1" },
      show_data_source_title: false,
      data_sources: [{ id: "ds-1", name: "Cases" }],
    } as any);
    const created = await dispatch("create_database", {
      parent: { type: "page_id", page_id: "p-1" },
      title: "Cases",
      properties: { Name: { type: "title", title: {} } },
      show_data_source_title: false,
    });
    expect(created).toMatchObject({ ok: true, data: { id: "db-new", show_data_source_title: false } });
    expect(notionStub.databases.create).toHaveBeenCalledWith(
      expect.objectContaining({ show_data_source_title: false })
    );

    notionStub.databases.update.mockResolvedValue({
      object: "database",
      id: "db-new",
      url: "https://notion.so/db-new",
      title: [{ type: "text", plain_text: "Cases", annotations: {}, href: null }],
      description: [],
      parent: { type: "page_id", page_id: "p-1" },
      show_data_source_title: true,
      data_sources: [{ id: "ds-1", name: "Cases" }],
    } as any);
    const updated = await dispatch("update_database", {
      database_id: "db-new",
      show_data_source_title: true,
    });
    // The provider default true is omitted from slim reads to avoid expanding
    // unrelated database response shapes. Explicit false remains visible.
    expect(updated).toMatchObject({ ok: true, data: { id: "db-new" } });
    expect((updated as { data: Record<string, unknown> }).data).not.toHaveProperty("show_data_source_title");
    expect(notionStub.databases.update).toHaveBeenCalledWith(
      expect.objectContaining({ database_id: "db-new", show_data_source_title: true })
    );
  });
});
