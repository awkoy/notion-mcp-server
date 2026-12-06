import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

type Call = { method: string; args: unknown };
const calls: Call[] = [];

const notionStub = {
  databases: {
    retrieve: vi.fn(),
    query: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  dataSources: {
    query: vi.fn(),
    retrieve: vi.fn(),
    update: vi.fn(),
  },
  pages: {
    create: vi.fn(),
    move: vi.fn(),
    retrieve: vi.fn(),
    properties: { retrieve: vi.fn() },
    retrieveMarkdown: vi.fn(),
    updateMarkdown: vi.fn(),
    update: vi.fn(),
  },
  comments: {
    create: vi.fn(),
    retrieve: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  blocks: {
    children: {
      append: vi.fn(),
    },
  },
};

vi.mock("../src/services/notion.js", () => ({
  getClient: async () => notionStub,
}));

import { initOperations } from "../src/operations/index.js";
import { dispatch } from "../src/dispatch/index.js";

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
    if (obj && typeof obj === "object") {
      for (const v of Object.values(obj as Record<string, unknown>)) resetAll(v);
    }
  };
  resetAll(notionStub);
});

// ────────────────────────────────────────────────────────────────────────
// query_database
// ────────────────────────────────────────────────────────────────────────

describe("query_database", () => {
  it("auto-resolves a single-source database via databases.retrieve", async () => {
    notionStub.databases.retrieve.mockImplementation(async (args) => {
      calls.push({ method: "databases.retrieve", args });
      return { object: "database", title: [], id: "db-1", data_sources: [{ id: "ds-only", name: "S" }] };
    });
    notionStub.dataSources.query.mockImplementation(async (args) => {
      calls.push({ method: "dataSources.query", args });
      return { object: "list", results: [], has_more: false, next_cursor: null };
    });

    const res = await dispatch("query_database", { database_id: "db-1" });
    expect((res as { ok: boolean }).ok).toBe(true);

    expect(calls[0]).toMatchObject({ method: "databases.retrieve", args: { database_id: "db-1" } });
    expect(calls[1]).toMatchObject({
      method: "dataSources.query",
      args: { data_source_id: "ds-only", page_size: 100 },
    });
  });

  it("returns multi_source_database envelope with available IDs in fix", async () => {
    notionStub.databases.retrieve.mockResolvedValue({
      object: "database", title: [],
      id: "db-2",
      data_sources: [{ id: "ds-a", name: "A" }, { id: "ds-b", name: "B" }],
    });

    const res = await dispatch("query_database", { database_id: "db-2" });
    expect((res as { ok: boolean }).ok).toBe(false);
    const err = (res as { error: { code: string; fix: string } }).error;
    expect(err.code).toBe("multi_source_database");
    expect(err.fix).toContain("ds-a");
    expect(err.fix).toContain("ds-b");
    expect(notionStub.dataSources.query).not.toHaveBeenCalled();
  });

  it("returns no_data_source when the database reports zero sources", async () => {
    notionStub.databases.retrieve.mockResolvedValue({ id: "db-3", data_sources: [] });

    const res = await dispatch("query_database", { database_id: "db-3" });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("no_data_source");
  });

  it("calls dataSources.query directly when data_source_id is passed", async () => {
    notionStub.dataSources.query.mockResolvedValue({
      object: "list",
      results: [],
      has_more: false,
      next_cursor: null,
    });

    const res = await dispatch("query_database", {
      data_source_id: "ds-direct",
      page_size: 25,
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.databases.retrieve).not.toHaveBeenCalled();
    expect(notionStub.dataSources.query).toHaveBeenCalledWith(
      expect.objectContaining({ data_source_id: "ds-direct", page_size: 25 })
    );
  });

  it("rejects payload that passes both database_id and data_source_id (XOR refine)", async () => {
    const res = await dispatch("query_database", {
      database_id: "db-x",
      data_source_id: "ds-x",
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
  });

  it("rejects payload that passes neither database_id nor data_source_id", async () => {
    const res = await dispatch("query_database", {});
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
  });

  it("translates `where` DSL into a Notion filter before hitting the SDK", async () => {
    notionStub.dataSources.query.mockImplementation(async (args) => {
      calls.push({ method: "dataSources.query", args });
      return { object: "list", results: [], has_more: false, next_cursor: null };
    });

    const res = await dispatch("query_database", {
      data_source_id: "ds-1",
      where: { Status: "Done" },
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(calls[0]).toMatchObject({
      method: "dataSources.query",
      args: {
        data_source_id: "ds-1",
        filter: { property: "Status", select: { equals: "Done" } },
      },
    });
  });

  it("walks pages when paginate:true and returns {results, truncated, pages_walked}", async () => {
    notionStub.dataSources.query
      .mockResolvedValueOnce({
        object: "list",
        results: [{ object: "page", id: "p-1", properties: {} }],
        has_more: true,
        next_cursor: "cur-1",
      })
      .mockResolvedValueOnce({
        object: "list",
        results: [{ object: "page", id: "p-2", properties: {} }],
        has_more: false,
        next_cursor: null,
      });

    const res = await dispatch("query_database", {
      data_source_id: "ds-1",
      paginate: true,
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    const data = (res as { data: { results: unknown[]; truncated: boolean; pages_walked: number } }).data;
    expect(data.results).toHaveLength(2);
    expect(data.truncated).toBe(false);
    expect(data.pages_walked).toBe(2);
    expect(notionStub.dataSources.query).toHaveBeenCalledTimes(2);
    expect(notionStub.dataSources.query).toHaveBeenLastCalledWith(
      expect.objectContaining({ start_cursor: "cur-1" })
    );
  });

  it("reports truncated:true when paginate:true hits page_limit before exhausting", async () => {
    notionStub.dataSources.query.mockResolvedValue({
      object: "list",
      results: [
        { object: "page", id: "p-1", properties: {} },
        { object: "page", id: "p-2", properties: {} },
      ],
      has_more: true,
      next_cursor: "more",
    });

    const res = await dispatch("query_database", {
      data_source_id: "ds-1",
      paginate: true,
      page_limit: 2,
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    const data = (res as { data: { results: unknown[]; truncated: boolean; pages_walked: number } }).data;
    expect(data.results).toHaveLength(2);
    expect(data.truncated).toBe(true);
    expect(data.pages_walked).toBe(1);
  });

  it("rejects passing both `where` and `filter` (mutual-exclusion refine)", async () => {
    const res = await dispatch("query_database", {
      data_source_id: "ds-1",
      where: { Status: "Done" },
      filter: { property: "Status", select: { equals: "Done" } },
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    const err = (res as { error: { code: string; example?: unknown; schema?: unknown } }).error;
    expect(err.code).toBe("validation_error");
    // Top-level refine errors carry an example payload but no schema noise.
    expect(err.example).toBeDefined();
    expect(notionStub.dataSources.query).not.toHaveBeenCalled();
  });

  it("surfaces where_compile_error when DSL value is malformed", async () => {
    const res = await dispatch("query_database", {
      data_source_id: "ds-1",
      where: { Priority: { __type: "number", contains: "foo" } },
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("where_compile_error");
    expect(notionStub.dataSources.query).not.toHaveBeenCalled();
  });

  it("hoists the common parent off rows to the list level (non-verbose)", async () => {
    const parent = { type: "data_source_id", data_source_id: "ds-1" };
    notionStub.dataSources.query.mockResolvedValue({
      object: "list",
      results: [
        { object: "page", id: "p-1", url: "u1", properties: {}, parent },
        { object: "page", id: "p-2", url: "u2", properties: {}, parent },
      ],
      has_more: false,
      next_cursor: null,
    });

    const res = await dispatch("query_database", { data_source_id: "ds-1" });
    const data = (res as {
      data: { parent: unknown; results: Array<Record<string, unknown>> };
    }).data;
    expect(data.parent).toEqual(parent);
    for (const row of data.results) {
      expect(row).not.toHaveProperty("parent");
    }
  });

  it("preserves per-row parent when verbose=true", async () => {
    const parent = { type: "data_source_id", data_source_id: "ds-1" };
    notionStub.dataSources.query.mockResolvedValue({
      object: "list",
      results: [{ object: "page", id: "p-1", url: "u1", properties: {}, parent }],
      has_more: false,
      next_cursor: null,
    });

    const res = await dispatch("query_database", { data_source_id: "ds-1", verbose: true });
    const data = (res as { data: { results: Array<Record<string, unknown>> } }).data;
    expect(data).not.toHaveProperty("parent");
    expect(data.results[0]).toHaveProperty("parent");
  });
});

// ────────────────────────────────────────────────────────────────────────
// Data-source ops
// ────────────────────────────────────────────────────────────────────────

describe("list_data_sources", () => {
  it("returns slim summary by default", async () => {
    notionStub.databases.retrieve.mockResolvedValue({
      object: "database", title: [],
      id: "db-1",
      data_sources: [
        { id: "ds-1", name: "Source A" },
        { id: "ds-2", name: "Source B" },
      ],
    });

    const res = await dispatch("list_data_sources", { database_id: "db-1" });
    expect(res).toMatchObject({
      ok: true,
      data: {
        database_id: "db-1",
        data_sources: [
          { id: "ds-1", name: "Source A" },
          { id: "ds-2", name: "Source B" },
        ],
      },
    });
  });

  it("includes read-only sync metadata without treating null health as unhealthy", async () => {
    notionStub.databases.retrieve.mockResolvedValue({
      object: "database", id: "db-1", title: [],
      data_sources: [{
        id: "ds-1", name: "Issues",
        sync_metadata: {
          external_database_sync: { sync_id: "s-1", provider: "github" },
          resource: "issues", health: null,
        },
      }],
    });
    const res = await dispatch("list_data_sources", { database_id: "db-1" });
    expect(res).toMatchObject({ ok: true, data: { data_sources: [{
      id: "ds-1", sync_metadata: {
        external_database_sync: { provider: "github" }, health: null,
      },
    }] } });
  });

  it("returns the raw data_sources field when verbose=true", async () => {
    notionStub.databases.retrieve.mockResolvedValue({
      object: "database", title: [],
      id: "db-1",
      data_sources: [{ id: "ds-1", name: "A", extra: "raw" }],
    });

    const res = await dispatch("list_data_sources", { database_id: "db-1", verbose: true });
    expect((res as { ok: true; data: { data_sources: unknown[] } }).data.data_sources[0]).toMatchObject(
      { id: "ds-1", name: "A", extra: "raw" }
    );
  });
});

describe("get_data_source", () => {
  it("slim shape maps property names to types", async () => {
    notionStub.dataSources.retrieve.mockResolvedValue({
      object: "data_source",
      id: "ds-1",
      parent: { type: "database_id", database_id: "db-1" },
      title: [{ plain_text: "Tasks" }],
      description: [],
      properties: { Name: { type: "title" }, Status: { type: "status" } },
    });

    const res = await dispatch("get_data_source", { data_source_id: "ds-1" });
    expect(res).toMatchObject({
      ok: true,
      data: {
        id: "ds-1",
        title: "Tasks",
        properties: { Name: "title", Status: "status" },
      },
    });
  });

  it("verbose returns the raw SDK response", async () => {
    const raw = {
      object: "data_source",
      id: "ds-1",
      parent: {},
      title: [],
      properties: {},
      extra: "kept",
    };
    notionStub.dataSources.retrieve.mockResolvedValue(raw);

    const res = await dispatch("get_data_source", { data_source_id: "ds-1", verbose: true });
    expect((res as { data: unknown }).data).toEqual(raw);
  });
});

describe("update_data_source", () => {
  it("forwards only provided fields", async () => {
    notionStub.dataSources.update.mockResolvedValue({ id: "ds-1" });

    const res = await dispatch("update_data_source", {
      data_source_id: "ds-1",
      icon: { type: "emoji", emoji: "📚" },
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.dataSources.update).toHaveBeenCalledWith({
      data_source_id: "ds-1",
      icon: { type: "emoji", emoji: "📚" },
    });
  });

  it("rejects the trash fields with a self-healing envelope pointing to delete_data_source", async () => {
    const res = await dispatch("update_data_source", {
      data_source_id: "ds-1",
      archived: true,
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    const err = (res as { error: { code: string; fix: string } }).error;
    expect(err.code).toBe("trash_moved");
    expect(err.fix).toContain("delete_data_source");
    expect(notionStub.dataSources.update).not.toHaveBeenCalled();
  });
});

describe("delete_data_source in_trash handling", () => {
  it("forwards in_trash when caller passes in_trash", async () => {
    notionStub.dataSources.update.mockResolvedValue({ id: "ds-1" });

    await dispatch("delete_data_source", { data_source_id: "ds-1", in_trash: true });
    const call = notionStub.dataSources.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call.in_trash).toBe(true);
    expect(call).not.toHaveProperty("archived");
  });

  it("routes legacy archived to in_trash (2026-03-11 surface)", async () => {
    notionStub.dataSources.update.mockResolvedValue({ id: "ds-1" });

    await dispatch("delete_data_source", { data_source_id: "ds-1", archived: true });
    expect(notionStub.dataSources.update).toHaveBeenCalledWith({
      data_source_id: "ds-1",
      in_trash: true,
    });
    const call = notionStub.dataSources.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call).not.toHaveProperty("archived");
  });

  it("prefers in_trash when both are passed", async () => {
    notionStub.dataSources.update.mockResolvedValue({ id: "ds-1" });

    await dispatch("delete_data_source", {
      data_source_id: "ds-1",
      in_trash: false,
      archived: true,
    });
    const call = notionStub.dataSources.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call.in_trash).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────────────────
// Page ops: move, markdown
// ────────────────────────────────────────────────────────────────────────

describe("move_page", () => {
  it("forwards parent on the SDK call (matching the move endpoint body)", async () => {
    notionStub.pages.move.mockResolvedValue({
      id: "p-1",
      url: "https://notion.so/p-1",
      properties: { title: { title: [{ plain_text: "T" }] } },
      parent: { type: "page_id", page_id: "dest" },
    });

    const res = await dispatch("move_page", {
      page_id: "p-1",
      parent: { type: "page_id", page_id: "dest" },
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.pages.move).toHaveBeenCalledWith({
      page_id: "p-1",
      parent: { type: "page_id", page_id: "dest" },
    });
  });

  it("accepts data_source_id parent", async () => {
    notionStub.pages.move.mockResolvedValue({
      id: "p-1",
      url: "u",
      properties: {},
      parent: { type: "data_source_id", data_source_id: "ds-1" },
    });

    const res = await dispatch("move_page", {
      page_id: "p-1",
      parent: { type: "data_source_id", data_source_id: "ds-1" },
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.pages.move).toHaveBeenCalledWith({
      page_id: "p-1",
      parent: { type: "data_source_id", data_source_id: "ds-1" },
    });
  });

  it("rejects unsupported parent variants with self-healing envelope", async () => {
    const res = await dispatch("move_page", {
      page_id: "p-1",
      parent: { type: "database_id", database_id: "db-1" },
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    const err = (res as { error: { code: string; fix: string } }).error;
    expect(err.code).toBe("unsupported_parent");
    expect(err.fix).toContain("list_data_sources");
    expect(notionStub.pages.move).not.toHaveBeenCalled();
  });

  it("rejects workspace parent (move endpoint only supports page_id or data_source_id)", async () => {
    const res = await dispatch("move_page", {
      page_id: "p-1",
      parent: { type: "workspace", workspace: true },
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("unsupported_parent");
  });
});

describe("get_page_markdown", () => {
  it("returns the server-rendered markdown body", async () => {
    notionStub.pages.retrieveMarkdown.mockResolvedValue({ markdown: "# Hi\n\nBody" });

    const res = await dispatch("get_page_markdown", { page_id: "p-1" });
    expect(res).toMatchObject({
      ok: true,
      data: { page_id: "p-1", markdown: "# Hi\n\nBody" },
    });
  });

  it("allows opt-in v2 markdown with transcript inclusion", async () => {
    notionStub.pages.retrieveMarkdown.mockResolvedValue({ markdown: "# v2" });
    const res = await dispatch("get_page_markdown", {
      page_id: "p-1", markdown_version: "v2", include_transcript: true,
    });
    expect(res).toMatchObject({ ok: true, data: { markdown: "# v2" } });
    expect(notionStub.pages.retrieveMarkdown).toHaveBeenCalledWith({
      page_id: "p-1", markdown_version: "v2", include_transcript: true,
    });
  });

  it("preserves Notion parser warnings on markdown reads", async () => {
    notionStub.pages.retrieveMarkdown.mockResolvedValue({
      markdown: "Body", truncated: false, unknown_block_ids: [],
      warnings: [{ code: "render_warning", message: "Unrendered content" }],
    });
    const res = await dispatch("get_page_markdown", { page_id: "p-1" });
    expect(res).toMatchObject({
      ok: true,
      data: { content_warnings: [{ code: "render_warning" }] },
      warnings: ["render_warning: Unrendered content"],
    });
  });

  it("falls back to empty string when SDK omits markdown", async () => {
    notionStub.pages.retrieveMarkdown.mockResolvedValue({});
    const res = await dispatch("get_page_markdown", { page_id: "p-1" });
    expect((res as { data: { markdown: string } }).data.markdown).toBe("");
  });

  it("reports a complete page as such, with no warning", async () => {
    notionStub.pages.retrieveMarkdown.mockResolvedValue({ markdown: "Body", truncated: false, unknown_block_ids: [] });
    const res = await dispatch("get_page_markdown", { page_id: "p-1" });
    expect(res).toMatchObject({ ok: true, data: { truncated: false, unknown_block_ids: [] } });
    expect(res).not.toHaveProperty("warnings");
  });

  it("passes truncated through and warns against replacing the page", async () => {
    notionStub.pages.retrieveMarkdown.mockResolvedValue({ markdown: "Body", truncated: true, unknown_block_ids: [] });
    const res = (await dispatch("get_page_markdown", { page_id: "p-1" })) as { data: unknown; warnings?: string[] };
    expect(res.data).toMatchObject({ truncated: true, unknown_block_ids: [] });
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings![0]).toContain("truncated");
    expect(res.warnings![0]).toContain("Do not replace the whole page");
  });

  it("passes unknown_block_ids through and warns against replacing the page", async () => {
    notionStub.pages.retrieveMarkdown.mockResolvedValue({
      markdown: 'Intro\n<unknown url="..." alt="child_page"/>',
      truncated: false,
      unknown_block_ids: ["b-1", "b-2"],
    });
    const res = (await dispatch("get_page_markdown", { page_id: "p-1" })) as { data: unknown; warnings?: string[] };
    expect(res.data).toMatchObject({ truncated: false, unknown_block_ids: ["b-1", "b-2"] });
    expect(res.warnings![0]).toContain("2 block(s) could not be loaded");
    expect(res.warnings![0]).toContain("update_page_markdown");
  });
});

describe("create_page Markdown versioning", () => {
  it("sends explicit v2 markdown natively rather than converting it to GFM blocks", async () => {
    notionStub.pages.create.mockResolvedValue({
      id: "new-1", object: "page", properties: {}, parent: { type: "page_id", page_id: "p-root" },
    });
    const result = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" },
      title: "V2 document",
      markdown: "## Heading\n\n<mention-date start=\"2026-11-26\"/>",
      markdown_version: "v2",
    });
    expect(result).toMatchObject({ ok: true });
    expect(notionStub.pages.create).toHaveBeenCalledWith(expect.objectContaining({
      markdown_version: "v2",
      markdown: "## Heading\n\n<mention-date start=\"2026-11-26\"/>",
    }));
    expect(notionStub.pages.create.mock.calls[0][0]).not.toHaveProperty("children");
  });

  it.each([
    { markdown: "", children: [], markdown_version: "v2" },
    { markdown: "", children: [{ object: "block", type: "paragraph", paragraph: { rich_text: [] } }], markdown_version: "v2" },
    { template: { type: "default" }, markdown: "", markdown_version: "v2" },
    { template: { type: "default" }, children: [] },
  ])("rejects mutually exclusive body fields with explicit native version or children: %j", async (body) => {
    const res = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" }, title: "Invalid body", ...body,
    });
    expect(res).toMatchObject({ ok: false });
    expect(notionStub.pages.create).not.toHaveBeenCalled();
  });

  it("preserves legacy children when markdown is an empty string and no version is selected", async () => {
    notionStub.pages.create.mockResolvedValue({
      id: "new-legacy", object: "page", properties: {},
      parent: { type: "page_id", page_id: "p-root" },
    });
    const children = [{ object: "block", type: "paragraph", paragraph: { rich_text: [] } }];
    const res = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" },
      title: "Legacy", markdown: "", children,
    });
    expect(res).toMatchObject({ ok: true });
    expect(notionStub.pages.create.mock.calls[0][0]).toMatchObject({ children });
    expect(notionStub.pages.create.mock.calls[0][0]).not.toHaveProperty("markdown");
    expect(notionStub.pages.create.mock.calls[0][0]).not.toHaveProperty("markdown_version");
  });

  it("preserves legacy template with an empty markdown placeholder", async () => {
    notionStub.pages.create.mockResolvedValue({
      id: "new-template", object: "page", properties: {},
      parent: { type: "data_source_id", data_source_id: "ds-1" },
    });
    const res = await dispatch("create_page", {
      parent: { type: "data_source_id", data_source_id: "ds-1" },
      title: "Template", markdown: "", template: { type: "default" },
    });
    expect(res).toMatchObject({ ok: true });
    expect(notionStub.pages.create.mock.calls[0][0]).toMatchObject({
      template: { type: "default" },
    });
    expect(notionStub.pages.create.mock.calls[0][0]).not.toHaveProperty("markdown");
  });

  it("forwards explicit v1 Markdown natively, without local block conversion", async () => {
    notionStub.pages.create.mockResolvedValue({
      id: "new-1", object: "page", properties: {}, parent: { type: "page_id", page_id: "p-root" },
    });
    const res = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" }, markdown: "**Legacy native**", markdown_version: "v1",
    });
    expect(res).toMatchObject({ ok: true });
    const request = notionStub.pages.create.mock.calls[0][0];
    expect(request).toMatchObject({ markdown: "**Legacy native**", markdown_version: "v1" });
    expect(request).not.toHaveProperty("children");
  });

  it("rejects markdown_version without markdown before creating anything", async () => {
    const result = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" }, title: "No body",
      markdown_version: "v2",
    });
    expect(result).toMatchObject({ ok: false });
    expect(notionStub.pages.create).not.toHaveBeenCalled();
  });
});

describe("update_page_markdown", () => {
  it("sends replace_content discriminator on default replace", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({ id: "p-1" });

    const res = await dispatch("update_page_markdown", {
      page_id: "p-1",
      markdown: "## Updated",
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
      page_id: "p-1",
      type: "replace_content",
      replace_content: { new_str: "## Updated" },
    });
  });

  it("forwards allow_deleting_content on replace", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({ id: "p-1" });

    await dispatch("update_page_markdown", {
      page_id: "p-1",
      markdown: "x",
      allow_deleting_content: true,
    });
    expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
      page_id: "p-1",
      type: "replace_content",
      replace_content: { new_str: "x", allow_deleting_content: true },
    });
  });

  it("maps insert_content.position into the insert_content discriminator", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({ id: "p-1" });

    await dispatch("update_page_markdown", {
      page_id: "p-1",
      markdown: "More",
      insert_content: { position: "end" },
    });
    expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
      page_id: "p-1",
      type: "insert_content",
      insert_content: {
        content: "More",
        position: { type: "end" },
      },
    });
  });

  it.each(["after_content", "before_content"] as const)(
    "sends exact v2 %s anchor to SDK", async (type) => {
      notionStub.pages.updateMarkdown.mockResolvedValue({ id: "p-1" });
      const result = await dispatch("update_page_markdown", {
        page_id: "p-1", markdown: "New entry", markdown_version: "v2",
        insert_content: { position: { type, anchor: "## Action items" } },
      });
      expect(result).toMatchObject({ ok: true });
      expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
        page_id: "p-1", markdown_version: "v2", type: "insert_content",
        insert_content: {
          content: "New entry",
          position: { type, anchor: "## Action items" },
        },
      });
    }
  );

  it("rejects anchored insertion with v1 or omitted Markdown version", async () => {
    for (const markdown_version of [undefined, "v1"]) {
      const result = await dispatch("update_page_markdown", {
        page_id: "p-1", markdown: "New entry", ...(markdown_version ? { markdown_version } : {}),
        insert_content: { position: { type: "after_content", anchor: "## Action items" } },
      });
      expect(result).toMatchObject({ ok: false });
    }
    expect(notionStub.pages.updateMarkdown).not.toHaveBeenCalled();
  });

  it.each(["after_content", "before_content"] as const)(
    "rejects whitespace-only %s anchors without calling the SDK", async (type) => {
      for (const anchor of ["", " ", "\t", "\n", " \r\n\t "]) {
        expect(await dispatch("update_page_markdown", {
          page_id: "p-1", markdown: "New entry", markdown_version: "v2",
          insert_content: { position: { type, anchor } },
        })).toMatchObject({ ok: false });
      }
      expect(notionStub.pages.updateMarkdown).not.toHaveBeenCalled();
    }
  );

  it.each(["after_content", "before_content"] as const)(
    "preserves meaningful whitespace in %s anchors", async (type) => {
      const anchor = "  - [ ] Draft agenda\n";
      notionStub.pages.updateMarkdown.mockResolvedValue({ id: "p-1" });
      expect(await dispatch("update_page_markdown", {
        page_id: "p-1", markdown: "New entry", markdown_version: "v2",
        insert_content: { position: { type, anchor } },
      })).toMatchObject({ ok: true });
      expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith(
        expect.objectContaining({ insert_content: { content: "New entry", position: { type, anchor } } })
      );
    }
  );

  it("rejects an empty anchor and ambiguous anchor/after selectors", async () => {
    const empty = await dispatch("update_page_markdown", {
      page_id: "p-1", markdown: "New entry", markdown_version: "v2",
      insert_content: { position: { type: "before_content", anchor: "" } },
    });
    const mixed = await dispatch("update_page_markdown", {
      page_id: "p-1", markdown: "New entry", markdown_version: "v2",
      insert_content: { position: { type: "before_content", anchor: "## Heading" }, after: "old...text" },
    });
    expect(empty).toMatchObject({ ok: false });
    expect(mixed).toMatchObject({ ok: false });
    expect(notionStub.pages.updateMarkdown).not.toHaveBeenCalled();
  });

  it("forwards insert_content.after as an ellipsis selector", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({ id: "p-1" });

    await dispatch("update_page_markdown", {
      page_id: "p-1",
      markdown: "More",
      insert_content: { after: "beginning text...ending text" },
    });
    expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
      page_id: "p-1",
      type: "insert_content",
      insert_content: {
        content: "More",
        after: "beginning text...ending text",
      },
    });
  });

  it("uses v2 targeted updates without replacing the entire page", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({
      object: "page_markdown", id: "p-1",
      truncated: false, unknown_block_ids: [],
    });
    const res = await dispatch("update_page_markdown", {
      page_id: "p-1", markdown_version: "v2",
      content_updates: [{ old_str: "Old", new_str: "New" }],
    });
    expect(res).toMatchObject({ ok: true, data: { truncated: false } });
    expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
      page_id: "p-1", markdown_version: "v2", type: "update_content",
      update_content: {
        content_updates: [{ old_str: "Old", new_str: "New" }],
      },
    });
  });

  it("passes replace_all_matches and deletion control only inside the edit body", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({ id: "p-1" });
    await dispatch("update_page_markdown", {
      page_id: "p-1", allow_deleting_content: false,
      content_updates: [{ old_str: "Old", new_str: "", replace_all_matches: true }],
    });
    expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
      page_id: "p-1", type: "update_content",
      update_content: {
        content_updates: [{ old_str: "Old", new_str: "", replace_all_matches: true }],
        allow_deleting_content: false,
      },
    });
  });

  it("does not conceal partial-match parser warnings", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({
      object: "page_markdown", id: "p-1", truncated: true,
      unknown_block_ids: ["hidden"],
      warnings: [{ code: "update_content_no_match", message: "second edit did not match" }],
    });
    const res = await dispatch("update_page_markdown", {
      page_id: "p-1",
      content_updates: [
        { old_str: "first", new_str: "one" },
        { old_str: "second", new_str: "two" },
      ],
    });
    expect(res).toMatchObject({
      ok: true,
      data: { truncated: true, unknown_block_ids: ["hidden"],
        reconciliation_required: true,
        content_warnings: [{ code: "update_content_no_match" }] },
      warnings: ["update_content_no_match: second edit did not match"],
    });
  });

  it("exposes async task receipt without claiming the content was updated", async () => {
    notionStub.pages.updateMarkdown.mockResolvedValue({
      object: "async_task", id: "task-1", status: "queued",
      status_url: "/v1/async_tasks/task-1", poll_after_seconds: 2,
    });
    const res = await dispatch("update_page_markdown", {
      page_id: "p-1", markdown: "Body", allow_async: true,
    });
    expect(res).toMatchObject({
      ok: true, data: { queued: true, task: { id: "task-1", status: "queued" } },
    });
    expect(notionStub.pages.updateMarkdown).toHaveBeenCalledWith({
      page_id: "p-1", allow_async: true, type: "replace_content",
      replace_content: { new_str: "Body" },
    });
  });

  it("rejects mixed replacement and targeted edit payloads before the SDK call", async () => {
    const res = await dispatch("update_page_markdown", {
      page_id: "p-1", markdown: "Whole page",
      content_updates: [{ old_str: "a", new_str: "b" }],
    });
    expect(res).toMatchObject({ ok: false });
    expect(notionStub.pages.updateMarkdown).not.toHaveBeenCalled();
  });

  it("rejects missing updates and empty old_str values", async () => {
    const missing = await dispatch("update_page_markdown", { page_id: "p-1" });
    const empty = await dispatch("update_page_markdown", {
      page_id: "p-1", content_updates: [{ old_str: "", new_str: "b" }],
    });
    expect(missing).toMatchObject({ ok: false });
    expect(empty).toMatchObject({ ok: false });
    expect(notionStub.pages.updateMarkdown).not.toHaveBeenCalled();
  });

  it("rejects ambiguous insertion selectors before any SDK write", async () => {
    const result = await dispatch("update_page_markdown", {
      page_id: "p-1", markdown: "More",
      insert_content: { after: "begin...end", position: "start" },
    });
    expect(result).toMatchObject({ ok: false });
    expect(notionStub.pages.updateMarkdown).not.toHaveBeenCalled();
  });
});

// ────────────────────────────────────────────────────────────────────────
// Comments
// ────────────────────────────────────────────────────────────────────────

describe("get_comment", () => {
  it("returns slim {id, created_by, text}", async () => {
    notionStub.comments.retrieve.mockResolvedValue({
      id: "c-1",
      created_by: { id: "u-1" },
      created_time: "2026-01-01",
      rich_text: [{ plain_text: "Hi" }],
    });

    const res = await dispatch("get_comment", { comment_id: "c-1" });
    expect(res).toMatchObject({
      ok: true,
      data: { id: "c-1", created_by: "u-1", text: "Hi" },
    });
    // created_time was dropped in v2.3 for consistency with other slim shapes
    expect((res as { data: Record<string, unknown> }).data).not.toHaveProperty("created_time");
  });
});

describe("Markdown v2 comment integration", () => {
  it.each([
    ["add_page_comment", { page_id: "p-1" }, { parent: { page_id: "p-1" } }],
    ["add_discussion_comment", { discussion_id: "d-1" }, { discussion_id: "d-1" }],
  ] as const)("forwards v2 on %s only with markdown", async (operation, ids, expected) => {
    notionStub.comments.create.mockResolvedValue({ id: "c-v2", rich_text: [] });
    const result = await dispatch(operation, { ...ids, markdown: "**Comment**", markdown_version: "v2" });
    expect(result).toMatchObject({ ok: true });
    expect(notionStub.comments.create).toHaveBeenCalledWith({
      ...expected, markdown: "**Comment**", markdown_version: "v2",
    });
  });

  it("rejects version flags with plain text or rich text before calling Notion", async () => {
    const page = await dispatch("add_page_comment", {
      page_id: "p-1", text: "plain", markdown_version: "v2",
    });
    const discussion = await dispatch("add_discussion_comment", {
      discussion_id: "d-1", text: "plain", markdown_version: "v2",
    });
    const update = await dispatch("update_comment", {
      comment_id: "c-1", rich_text: [], markdown_version: "v2",
    });
    expect(page).toMatchObject({ ok: false });
    expect(discussion).toMatchObject({ ok: false });
    expect(update).toMatchObject({ ok: false });
    expect(notionStub.comments.create).not.toHaveBeenCalled();
    expect(notionStub.comments.update).not.toHaveBeenCalled();
  });
});

describe("update_comment", () => {
  it("forwards markdown_version on native v2 comment edit", async () => {
    notionStub.comments.update.mockResolvedValue({ id: "c-1", rich_text: [] });
    const res = await dispatch("update_comment", {
      comment_id: "c-1", markdown: "Updated **body**", markdown_version: "v2",
    });
    expect(res).toMatchObject({ ok: true });
    expect(notionStub.comments.update).toHaveBeenCalledWith({
      comment_id: "c-1", markdown: "Updated **body**", markdown_version: "v2",
    });
  });

  it("sends markdown body when markdown is provided", async () => {
    notionStub.comments.update.mockResolvedValue({ id: "c-1" });

    const res = await dispatch("update_comment", {
      comment_id: "c-1",
      markdown: "**bold**",
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.comments.update).toHaveBeenCalledWith({
      comment_id: "c-1",
      markdown: "**bold**",
    });
  });

  it("sends rich_text body when rich_text is provided", async () => {
    notionStub.comments.update.mockResolvedValue({ id: "c-1" });

    await dispatch("update_comment", {
      comment_id: "c-1",
      rich_text: [{ type: "text", text: { content: "Hi" } }],
    });
    expect(notionStub.comments.update).toHaveBeenCalledWith({
      comment_id: "c-1",
      rich_text: [{ type: "text", text: { content: "Hi" } }],
    });
  });

  it("rejects payload with neither markdown nor rich_text (XOR refine)", async () => {
    const res = await dispatch("update_comment", { comment_id: "c-1" });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
    expect(notionStub.comments.update).not.toHaveBeenCalled();
  });

  it("rejects payload with both markdown and rich_text (XOR refine)", async () => {
    const res = await dispatch("update_comment", {
      comment_id: "c-1",
      markdown: "x",
      rich_text: [{}],
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
  });
});

describe("comment body field-presence safety", () => {
  it.each([
    ["add_page_comment", { page_id: "p-1" }, { text: "", markdown: "replacement" }],
    ["add_page_comment", { page_id: "p-1" }, { text: "intended text", markdown: "" }],
    ["add_discussion_comment", { discussion_id: "d-1" }, { text: "", markdown: "replacement" }],
    ["add_discussion_comment", { discussion_id: "d-1" }, { text: "intended text", markdown: "" }],
  ] as const)("rejects conflicting present bodies for %s with %j", async (operation, ids, body) => {
    const result = await dispatch(operation, { ...ids, ...body });
    expect(result).toMatchObject({ ok: false });
    const issues = (result as { error: { issues?: Array<{ message: string }> } }).error.issues ?? [];
    expect(issues.map((issue) => issue.message)).toContain("Pass exactly one of `text` or `markdown`.");
    expect(notionStub.comments.create).not.toHaveBeenCalled();
  });

  it.each([
    { rich_text: [], markdown: "" },
    { rich_text: [{ type: "text", text: { content: "Keep" } }], markdown: "" },
  ])("rejects conflicting comment update bodies without mutation: %j", async (body) => {
    const result = await dispatch("update_comment", { comment_id: "c-1", ...body });
    expect(result).toMatchObject({ ok: false });
    const issues = (result as { error: { issues?: Array<{ message: string }> } }).error.issues ?? [];
    expect(issues.map((issue) => issue.message)).toContain("Pass exactly one of `rich_text` or `markdown`.");
    expect(notionStub.comments.update).not.toHaveBeenCalled();
  });

  it.each([
    ["add_page_comment", { page_id: "p-1" }],
    ["add_discussion_comment", { discussion_id: "d-1" }],
  ] as const)("preserves empty-content rejection for %s", async (operation, ids) => {
    for (const body of [{ text: "" }, { markdown: "" }]) {
      expect(await dispatch(operation, { ...ids, ...body })).toMatchObject({ ok: false });
    }
    expect(notionStub.comments.create).not.toHaveBeenCalled();
  });

  it("accepts rich_text: [] alone and forwards it without Markdown", async () => {
    notionStub.comments.update.mockResolvedValue({ id: "c-1", rich_text: [] });
    const result = await dispatch("update_comment", { comment_id: "c-1", rich_text: [] });
    expect(result).toMatchObject({ ok: true });
    expect(notionStub.comments.update).toHaveBeenCalledTimes(1);
    expect(notionStub.comments.update).toHaveBeenCalledWith({
      comment_id: "c-1", rich_text: [],
    });
  });

  it.each([
    ["add_page_comment", { page_id: "p-1" }, { parent: { page_id: "p-1" } }],
    ["add_discussion_comment", { discussion_id: "d-1" }, { discussion_id: "d-1" }],
    ["update_comment", { comment_id: "c-1" }, { comment_id: "c-1" }],
  ] as const)("passes both supported markdown versions for %s", async (operation, ids, expected) => {
    notionStub.comments.create.mockResolvedValue({ id: "c-1", rich_text: [] });
    notionStub.comments.update.mockResolvedValue({ id: "c-1", rich_text: [] });
    for (const version of ["v1", "v2"] as const) {
      const result = await dispatch(operation, { ...ids, markdown: "**Body**", markdown_version: version });
      expect(result).toMatchObject({ ok: true });
      const method = operation === "update_comment"
        ? notionStub.comments.update : notionStub.comments.create;
      expect(method).toHaveBeenLastCalledWith({
        ...expected, markdown: "**Body**", markdown_version: version,
      });
    }
    const method = operation === "update_comment"
      ? notionStub.comments.update : notionStub.comments.create;
    expect(method).toHaveBeenCalledTimes(2);
    const unused = operation === "update_comment"
      ? notionStub.comments.create : notionStub.comments.update;
    expect(unused).not.toHaveBeenCalled();
  });

  it("preserves empty Markdown rejection for comment update", async () => {
    expect(await dispatch("update_comment", { comment_id: "c-1", markdown: "" }))
      .toMatchObject({ ok: false });
    expect(notionStub.comments.update).not.toHaveBeenCalled();
  });
});

describe("delete_comment", () => {
  it("calls comments.delete and returns ok", async () => {
    notionStub.comments.delete.mockResolvedValue(undefined);

    const res = await dispatch("delete_comment", { comment_id: "c-1" });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.comments.delete).toHaveBeenCalledWith({ comment_id: "c-1" });
  });
});

describe("add_page_comment XOR refine", () => {
  it("rejects when both text and markdown are passed", async () => {
    const res = await dispatch("add_page_comment", {
      page_id: "p-1",
      text: "x",
      markdown: "y",
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
  });

  it("rejects when neither text nor markdown is passed", async () => {
    const res = await dispatch("add_page_comment", { page_id: "p-1" });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
  });
});

// ────────────────────────────────────────────────────────────────────────
// append_blocks: after vs position XOR
// ────────────────────────────────────────────────────────────────────────

describe("append_blocks position/after XOR", () => {
  it("rejects when both after and position are passed", async () => {
    const res = await dispatch("append_blocks", {
      block_id: "b-1",
      children: [{ type: "paragraph", paragraph: { rich_text: [] } }],
      after: "b-prev",
      position: "end",
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
  });
});

describe("append_blocks position wire shape", () => {
  it("wraps position string into {type: position} on the SDK call", async () => {
    notionStub.blocks.children.append.mockResolvedValue({ results: [] });
    await dispatch("append_blocks", {
      block_id: "b-1",
      children: [{ type: "paragraph", paragraph: { rich_text: [] } }],
      position: "end",
    });
    const call = notionStub.blocks.children.append.mock.calls[0][0] as Record<string, unknown>;
    expect(call.position).toEqual({ type: "end" });
  });

  it("translates legacy after into position.after_block", async () => {
    notionStub.blocks.children.append.mockResolvedValue({ results: [] });
    await dispatch("append_blocks", {
      block_id: "b-1",
      children: [{ type: "paragraph", paragraph: { rich_text: [] } }],
      after: "b-prev",
    });
    const call = notionStub.blocks.children.append.mock.calls[0][0] as Record<string, unknown>;
    expect(call.position).toEqual({ type: "after_block", after_block: { id: "b-prev" } });
    expect(call).not.toHaveProperty("after");
  });

  it("omits position when neither after nor position is given", async () => {
    notionStub.blocks.children.append.mockResolvedValue({ results: [] });
    await dispatch("append_blocks", {
      block_id: "b-1",
      children: [{ type: "paragraph", paragraph: { rich_text: [] } }],
    });
    const call = notionStub.blocks.children.append.mock.calls[0][0] as Record<string, unknown>;
    expect(call).not.toHaveProperty("position");
    expect(call).not.toHaveProperty("after");
  });
});

describe("append_blocks response shape", () => {
  it("returns {appended, ids} by default (default position, end)", async () => {
    notionStub.blocks.children.append.mockResolvedValue({
      results: [
        { object: "block", id: "blk-1", type: "paragraph", paragraph: { rich_text: [] } },
        { object: "block", id: "blk-2", type: "paragraph", paragraph: { rich_text: [] } },
      ],
    });
    const res = await dispatch("append_blocks", {
      block_id: "b-1",
      children: [
        { type: "paragraph", paragraph: { rich_text: [] } },
        { type: "paragraph", paragraph: { rich_text: [] } },
      ],
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect((res as { data: unknown }).data).toEqual({
      appended: 2,
      ids: ["blk-1", "blk-2"],
    });
  });

  it("slices to the requested count for position:'start' (Notion returns the full child set)", async () => {
    notionStub.blocks.children.append.mockResolvedValue({
      results: [
        { object: "block", id: "blk-new-1", type: "paragraph", paragraph: { rich_text: [] } },
        { object: "block", id: "blk-old-A", type: "paragraph", paragraph: { rich_text: [] } },
        { object: "block", id: "blk-old-B", type: "paragraph", paragraph: { rich_text: [] } },
      ],
    });
    const res = await dispatch("append_blocks", {
      block_id: "b-1",
      children: [{ type: "paragraph", paragraph: { rich_text: [] } }],
      position: "start",
    });
    expect((res as { data: { ids: string[] } }).data.ids).toEqual(["blk-new-1"]);
  });

  it("omits ids when the response is unexpectedly short", async () => {
    notionStub.blocks.children.append.mockResolvedValue({ results: [] });
    const res = await dispatch("append_blocks", {
      block_id: "b-1",
      children: [{ type: "paragraph", paragraph: { rich_text: [] } }],
    });
    const data = (res as { data: Record<string, unknown> }).data;
    expect(data.appended).toBe(1);
    expect(data).not.toHaveProperty("ids");
  });
});

// ────────────────────────────────────────────────────────────────────────
// 2025-09-03 surface modernization
// ────────────────────────────────────────────────────────────────────────

describe("create_database uses initial_data_source shape", () => {
  it("nests properties under initial_data_source per 2025-09-03 surface", async () => {
    notionStub.databases.create.mockResolvedValue({
      id: "db-new",
      title: [{ plain_text: "Tasks" }],
      properties: {},
    });

    const res = await dispatch("create_database", {
      parent: { type: "page_id", page_id: "p-1" },
      title: "Tasks",
      properties: {
        Name: { type: "title", title: {} },
      },
    });
    expect((res as { ok: boolean }).ok).toBe(true);

    const call = notionStub.databases.create.mock.calls[0][0] as Record<string, unknown>;
    expect(call).not.toHaveProperty("properties");
    expect(call).toHaveProperty("initial_data_source");
    expect((call.initial_data_source as { properties: unknown }).properties).toEqual({
      Name: { type: "title", title: {} },
    });
  });

  it("rejects a one-character unique_id prefix locally rather than round-tripping to Notion", async () => {
    // Notion rejects single-letter prefixes with a generic 400; catch it at the
    // schema layer so the LLM gets a clear "fix" instead of an API echo.
    const res = await dispatch("create_database", {
      parent: { type: "page_id", page_id: "p-1" },
      title: "Tasks",
      properties: {
        Name: { type: "title", title: {} },
        Id: { type: "unique_id", unique_id: { prefix: "T" } },
      },
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
    expect(notionStub.databases.create).not.toHaveBeenCalled();
  });

  it("accepts a valid 2+ char unique_id prefix", async () => {
    notionStub.databases.create.mockResolvedValue({
      id: "db-new",
      title: [{ plain_text: "T" }],
      properties: {},
    });

    const res = await dispatch("create_database", {
      parent: { type: "page_id", page_id: "p-1" },
      title: "T",
      properties: {
        Name: { type: "title", title: {} },
        Id: { type: "unique_id", unique_id: { prefix: "TSK" } },
      },
    });
    expect((res as { ok: boolean }).ok).toBe(true);
  });
});

describe("create_database with database_type", () => {
  const parent = { type: "page_id", page_id: "p-1" };
  const props = { Name: { type: "title", title: {} } };
  const typedDb = {
    object: "database",
    id: "db-typed",
    url: "u",
    title: [{ plain_text: "Tasks" }],
    description: [],
    parent: { type: "page_id", page_id: "p-1" },
    data_sources: [{ id: "ds-typed", name: "Tasks" }],
    icon: null,
    in_trash: false,
    is_inline: false,
    is_locked: false,
    database_type: "tasks",
  };
  type Failure = { ok: false; error: { code: string; message: string; fix: string } };

  it("sends database_type and neither title nor initial_data_source when title is omitted", async () => {
    notionStub.databases.create.mockResolvedValue(typedDb);
    const res = await dispatch("create_database", { parent, database_type: "tasks" });
    expect((res as { ok: boolean }).ok).toBe(true);
    const call = notionStub.databases.create.mock.calls[0][0] as Record<string, unknown>;
    expect(call).toEqual({ parent, database_type: "tasks", is_inline: false });
  });

  it("sends the title when one is given", async () => {
    notionStub.databases.create.mockResolvedValue(typedDb);
    await dispatch("create_database", { parent, database_type: "projects", title: "Roadmap" });
    const call = notionStub.databases.create.mock.calls[0][0] as Record<string, unknown>;
    expect(call.database_type).toBe("projects");
    expect(call.title).toEqual([{ type: "text", text: { content: "Roadmap" } }]);
    expect(call).not.toHaveProperty("initial_data_source");
  });

  it("keeps sending an empty title for an untyped database", async () => {
    notionStub.databases.create.mockResolvedValue(typedDb);
    await dispatch("create_database", { parent, properties: props });
    const call = notionStub.databases.create.mock.calls[0][0] as Record<string, unknown>;
    expect(call.title).toEqual([]);
    expect(call).not.toHaveProperty("database_type");
  });

  it.each([
    ["properties", { properties: props }],
    ["properties", { properties: {} }],
    ["initial_data_source", { initial_data_source: { properties: props } }],
  ])("rejects database_type with %s before any request", async (field, extra) => {
    const res = (await dispatch("create_database", {
      parent,
      database_type: "tasks",
      ...extra,
    })) as Failure;
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("validation_error");
    expect(res.error.message).toContain(`\`${field}\``);
    expect(res.error.fix).toContain(`Remove \`${field}\``);
    expect(notionStub.databases.create).not.toHaveBeenCalled();
  });

  it("rejects the combination per item in a batch", async () => {
    notionStub.databases.create.mockResolvedValue(typedDb);
    const res = (await dispatch("create_database", {
      items: [{ parent, database_type: "tasks", properties: props }, { parent, database_type: "skills" }],
      concurrency: 1,
    })) as { results: Array<{ ok: boolean; error?: { code: string; fix: string } }> };
    expect(res.results[0].ok).toBe(false);
    expect(res.results[0].error?.code).toBe("validation_error");
    expect(res.results[0].error?.fix).toContain("Remove `properties`");
    expect(res.results[1].ok).toBe(true);
    expect(notionStub.databases.create).toHaveBeenCalledTimes(1);
  });

  it("requires properties or database_type, and names both in the fix", async () => {
    const res = (await dispatch("create_database", { parent, title: "No schema" })) as Failure;
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("validation_error");
    expect(res.error.fix).toContain("`properties`");
    expect(res.error.fix).toContain("`database_type`");
    expect(notionStub.databases.create).not.toHaveBeenCalled();
  });

  it("rejects an unknown type", async () => {
    const res = (await dispatch("create_database", { parent, database_type: "wiki" })) as Failure;
    expect(res.error.code).toBe("validation_error");
    expect(notionStub.databases.create).not.toHaveBeenCalled();
  });

  it("points a raw initial_data_source at properties", async () => {
    const res = (await dispatch("create_database", {
      parent,
      initial_data_source: { properties: props },
    })) as Failure;
    expect(res.error.code).toBe("validation_error");
    expect(res.error.fix).toContain("top-level `properties`");
    expect(notionStub.databases.create).not.toHaveBeenCalled();
  });

  it("returns database_type in the slim create_database response", async () => {
    notionStub.databases.create.mockResolvedValue(typedDb);
    const res = (await dispatch("create_database", { parent, database_type: "tasks" })) as {
      data: Record<string, unknown>;
    };
    expect(res.data.database_type).toBe("tasks");
  });

  it("omits a null database_type from the slim response", async () => {
    notionStub.databases.create.mockResolvedValue({ ...typedDb, database_type: null });
    const res = (await dispatch("create_database", { parent, properties: props })) as {
      data: Record<string, unknown>;
    };
    expect(res.data).not.toHaveProperty("database_type");
  });

  it("returns database_type from get_data_source", async () => {
    notionStub.dataSources.retrieve.mockResolvedValue({
      object: "data_source",
      id: "ds-typed",
      url: "u",
      title: [{ plain_text: "Tasks" }],
      description: [],
      parent: { type: "database_id", database_id: "db-typed" },
      properties: { "Task name": { type: "title", title: {} } },
      icon: null,
      in_trash: false,
      database_type: "skills",
    });
    const res = (await dispatch("get_data_source", { data_source_id: "ds-typed" })) as {
      data: Record<string, unknown>;
    };
    expect(res.data.database_type).toBe("skills");
  });
});

describe("archive_page / restore_page use in_trash", () => {
  it("archive_page sends in_trash: true (not legacy archived)", async () => {
    notionStub.pages.update.mockResolvedValue({
      id: "p-1",
      url: "u",
      properties: {},
      parent: {},
      in_trash: true,
    });

    await dispatch("archive_page", { page_id: "p-1" });
    expect(notionStub.pages.update).toHaveBeenCalledWith({ page_id: "p-1", in_trash: true });
    const call = notionStub.pages.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call).not.toHaveProperty("archived");
  });

  it("restore_page sends in_trash: false", async () => {
    notionStub.pages.update.mockResolvedValue({
      id: "p-1",
      url: "u",
      properties: {},
      parent: {},
      in_trash: false,
    });

    await dispatch("restore_page", { page_id: "p-1" });
    expect(notionStub.pages.update).toHaveBeenCalledWith({ page_id: "p-1", in_trash: false });
  });
});

describe("delete_database in_trash handling", () => {
  it("forwards in_trash when caller passes in_trash", async () => {
    notionStub.databases.update.mockResolvedValue({ id: "db-1", title: [], properties: {} });

    await dispatch("delete_database", { database_id: "db-1", in_trash: true });
    const call = notionStub.databases.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call.in_trash).toBe(true);
    expect(call).not.toHaveProperty("archived");
  });

  it("forwards in_trash when caller passes legacy archived", async () => {
    notionStub.databases.update.mockResolvedValue({ id: "db-1", title: [], properties: {} });

    await dispatch("delete_database", { database_id: "db-1", archived: true });
    const call = notionStub.databases.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call.in_trash).toBe(true);
    expect(call).not.toHaveProperty("archived");
  });

  it("prefers in_trash when both are passed", async () => {
    notionStub.databases.update.mockResolvedValue({ id: "db-1", title: [], properties: {} });

    await dispatch("delete_database", {
      database_id: "db-1",
      in_trash: false,
      archived: true,
    });
    const call = notionStub.databases.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call.in_trash).toBe(false);
  });
});

describe("update_database properties migration", () => {
  it("rejects properties with a self-healing envelope pointing to update_data_source", async () => {
    const res = await dispatch("update_database", {
      database_id: "db-1",
      properties: { Name: { type: "title", title: {} } },
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    const err = (res as { error: { code: string; fix: string } }).error;
    expect(err.code).toBe("properties_moved");
    expect(err.fix).toContain("update_data_source");
    expect(notionStub.databases.update).not.toHaveBeenCalled();
  });

  it("does not forward properties even when other fields are present", async () => {
    notionStub.databases.update.mockResolvedValue({ id: "db-1", title: [], properties: {} });
    // sanity: bare update without properties still works
    await dispatch("update_database", { database_id: "db-1", title: "Renamed" });
    const call = notionStub.databases.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call).not.toHaveProperty("properties");
  });

  it("forwards is_locked when provided", async () => {
    notionStub.databases.update.mockResolvedValue({ id: "db-1", title: [], properties: {} });
    await dispatch("update_database", { database_id: "db-1", is_locked: true });
    const call = notionStub.databases.update.mock.calls[0][0] as Record<string, unknown>;
    expect(call.is_locked).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────────────
// Relation / people values past the 25 a page object carries
// ────────────────────────────────────────────────────────────────────────

const refs = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }));
const people = (n: number) => refs(n, "u").map((u) => ({ object: "user", ...u }));

function pageWith(properties: Record<string, unknown>, id = "p-1") {
  return {
    object: "page",
    id,
    url: `https://notion.so/${id}`,
    parent: { type: "data_source_id", data_source_id: "ds-1" },
    in_trash: false,
    created_time: "t",
    last_edited_time: "t",
    properties: { Name: { id: "title", type: "title", title: [{ plain_text: "Row" }] }, ...properties },
  };
}

// One page of a pages.properties.retrieve walk over a relation or people property.
function itemPage(type: "relation" | "people", values: unknown[], next: string | null) {
  return {
    object: "list",
    type: "property_item",
    results: values.map((v) => ({ object: "property_item", type, [type]: v })),
    has_more: next !== null,
    next_cursor: next,
  };
}

describe("get_page include_properties reads full relation and people lists", () => {
  it("walks pages.properties.retrieve for a relation Notion marked has_more", async () => {
    notionStub.pages.retrieve.mockResolvedValue(
      pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true } })
    );
    const all = refs(130, "r");
    notionStub.pages.properties.retrieve
      .mockResolvedValueOnce(itemPage("relation", all.slice(0, 100), "c-2"))
      .mockResolvedValueOnce(itemPage("relation", all.slice(100), null));

    const res = (await dispatch("get_page", { page_id: "p-1", include_properties: true })) as {
      data: { properties: Record<string, string[]>; truncated_properties?: string[] };
      warnings?: string[];
    };

    expect(notionStub.pages.properties.retrieve).toHaveBeenCalledTimes(2);
    expect(notionStub.pages.properties.retrieve.mock.calls[0][0]).toEqual({
      page_id: "p-1",
      property_id: "rel1",
      page_size: 100,
    });
    expect(notionStub.pages.properties.retrieve.mock.calls[1][0]).toMatchObject({ start_cursor: "c-2" });
    expect(res.data.properties.Tasks).toHaveLength(130);
    expect(res.data.properties.Tasks.at(-1)).toBe("r-129");
    expect(res.data).not.toHaveProperty("truncated_properties");
    expect(res).not.toHaveProperty("warnings");
  });

  it("reads a people property that holds exactly 25 (people carries no has_more)", async () => {
    notionStub.pages.retrieve.mockResolvedValue(pageWith({ Owners: { id: "ppl", type: "people", people: people(25) } }));
    notionStub.pages.properties.retrieve.mockResolvedValueOnce(itemPage("people", people(40), null));

    const res = (await dispatch("get_page", { page_id: "p-1", include_properties: true })) as {
      data: { properties: Record<string, string[]> };
    };
    expect(notionStub.pages.properties.retrieve).toHaveBeenCalledTimes(1);
    expect(res.data.properties.Owners).toHaveLength(40);
  });

  it("makes no extra call when no list was cut", async () => {
    notionStub.pages.retrieve.mockResolvedValue(
      pageWith({
        Tasks: { id: "rel1", type: "relation", relation: refs(3, "r"), has_more: false },
        Owners: { id: "ppl", type: "people", people: people(2) },
      })
    );
    const res = (await dispatch("get_page", { page_id: "p-1", include_properties: true })) as {
      data: { properties: Record<string, string[]> };
    };
    expect(notionStub.pages.properties.retrieve).not.toHaveBeenCalled();
    expect(res.data.properties.Tasks).toEqual(["r-0", "r-1", "r-2"]);
    expect(res).not.toHaveProperty("warnings");
  });

  it("makes no extra call without include_properties", async () => {
    notionStub.pages.retrieve.mockResolvedValue(
      pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true } })
    );
    const res = await dispatch("get_page", { page_id: "p-1" });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.pages.properties.retrieve).not.toHaveBeenCalled();
    expect(res).not.toHaveProperty("warnings");
  });

  it("stops at the page cap, flags the property and warns against writing it back", async () => {
    notionStub.pages.retrieve.mockResolvedValue(
      pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true } })
    );
    let n = 0;
    notionStub.pages.properties.retrieve.mockImplementation(async () => {
      n += 1;
      return itemPage("relation", refs(100, `r${n}`), `c-${n + 1}`);
    });

    const res = (await dispatch("get_page", { page_id: "p-1", include_properties: true })) as {
      data: { properties: Record<string, string[]>; truncated_properties?: string[] };
      warnings?: string[];
    };
    expect(notionStub.pages.properties.retrieve).toHaveBeenCalledTimes(10);
    expect(res.data.properties.Tasks).toHaveLength(1000);
    expect(res.data.truncated_properties).toEqual(["Tasks"]);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings![0]).toContain('"Tasks"');
    expect(res.warnings![0]).toContain("set_page_property");
  });

  it("keeps the page object's values and warns when a list cannot be read", async () => {
    notionStub.pages.retrieve.mockResolvedValue(
      pageWith({
        Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true },
        Owners: { id: "ppl", type: "people", people: people(25) },
      })
    );
    notionStub.pages.properties.retrieve.mockImplementation(async ({ property_id }: { property_id: string }) => {
      if (property_id === "rel1") throw new Error("boom");
      return itemPage("people", people(30), null);
    });

    const res = (await dispatch("get_page", { page_id: "p-1", include_properties: true })) as {
      ok: boolean;
      data: { properties: Record<string, string[]>; truncated_properties?: string[] };
      warnings?: string[];
    };
    expect(res.ok).toBe(true);
    expect(res.data.properties.Tasks).toHaveLength(25);
    expect(res.data.properties.Owners).toHaveLength(30);
    expect(res.data.truncated_properties).toEqual(["Tasks"]);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings![0]).toContain('property "Tasks" could not be read');
    expect(res.warnings![0]).toContain("boom");
    expect(res.warnings![0]).toContain("set_page_property");
  });

  it("verbose returns the raw page and warns that its lists are cut", async () => {
    const raw = pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true } });
    notionStub.pages.retrieve.mockResolvedValue(raw);

    const res = (await dispatch("get_page", { page_id: "p-1", include_properties: true, verbose: true })) as {
      data: unknown;
      warnings?: string[];
    };
    expect(res.data).toEqual(raw);
    expect(notionStub.pages.properties.retrieve).not.toHaveBeenCalled();
    expect(res.warnings![0]).toContain('"Tasks"');
    expect(res.warnings![0]).toContain("without verbose");
  });
});

describe("query_database flags rows whose relation or people lists were cut", () => {
  it("marks each cut row and adds one warning, without extra calls", async () => {
    notionStub.dataSources.query.mockResolvedValue({
      object: "list",
      results: [
        pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true } }, "p-1"),
        pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(2, "r"), has_more: false } }, "p-2"),
        pageWith({ Owners: { id: "ppl", type: "people", people: people(25) } }, "p-3"),
      ],
      has_more: false,
      next_cursor: null,
    });

    const res = (await dispatch("query_database", { data_source_id: "ds-1" })) as {
      data: { results: Array<{ id: string; truncated_properties?: string[] }> };
      warnings?: string[];
    };
    expect(notionStub.pages.properties.retrieve).not.toHaveBeenCalled();
    const byId = Object.fromEntries(res.data.results.map((r) => [r.id, r.truncated_properties]));
    expect(byId).toEqual({ "p-1": ["Tasks"], "p-2": undefined, "p-3": ["Owners"] });
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings![0]).toContain("2 row(s)");
    expect(res.warnings![0]).toContain('"Tasks", "Owners"');
    expect(res.warnings![0]).toContain("get_page include_properties:true");
  });

  it("warns on verbose rows too", async () => {
    notionStub.dataSources.query.mockResolvedValue({
      object: "list",
      results: [pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true } })],
      has_more: false,
      next_cursor: null,
    });
    const res = (await dispatch("query_database", { data_source_id: "ds-1", verbose: true })) as {
      warnings?: string[];
    };
    expect(res.warnings![0]).toContain("1 row(s)");
  });

  it("warns across pages when paginate is on", async () => {
    notionStub.dataSources.query
      .mockResolvedValueOnce({
        object: "list",
        results: [pageWith({}, "p-1")],
        has_more: true,
        next_cursor: "c-2",
      })
      .mockResolvedValueOnce({
        object: "list",
        results: [pageWith({ Tasks: { id: "rel1", type: "relation", relation: refs(25, "r"), has_more: true } }, "p-2")],
        has_more: false,
        next_cursor: null,
      });
    const res = (await dispatch("query_database", { data_source_id: "ds-1", paginate: true })) as {
      warnings?: string[];
    };
    expect(res.warnings![0]).toContain("1 row(s)");
  });

  it("adds no warning when nothing was cut", async () => {
    notionStub.dataSources.query.mockResolvedValue({
      object: "list",
      results: [pageWith({ Owners: { id: "ppl", type: "people", people: people(24) } })],
      has_more: false,
      next_cursor: null,
    });
    const res = await dispatch("query_database", { data_source_id: "ds-1" });
    expect(res).not.toHaveProperty("warnings");
  });
});

// ────────────────────────────────────────────────────────────────────────
// Status property definitions
// ────────────────────────────────────────────────────────────────────────

describe("status property definitions", () => {
  it("create_database sends a bare status property for Notion's default options", async () => {
    notionStub.databases.create.mockResolvedValue({ id: "db-new", title: [], properties: {} });

    const res = await dispatch("create_database", {
      parent: { type: "page_id", page_id: "p-1" },
      title: "Tasks",
      properties: { Name: { type: "title", title: {} }, State: { status: {} }, Phase: { type: "status" } },
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    const call = notionStub.databases.create.mock.calls[0][0] as { initial_data_source: { properties: unknown } };
    expect(call.initial_data_source.properties).toEqual({
      Name: { type: "title", title: {} },
      State: { type: "status", status: {} },
      Phase: { type: "status", status: {} },
    });
  });

  it("update_data_source sends status options with their groups", async () => {
    notionStub.dataSources.update.mockResolvedValue({ id: "ds-1" });
    const options = [
      { name: "Backlog", color: "gray", group: "To-do" },
      { name: "Building", group: "In progress", description: "Being worked on" },
      { name: "Shipped", color: "green", group: "Complete" },
    ];

    const res = await dispatch("update_data_source", {
      data_source_id: "ds-1",
      properties: { Stage: { type: "status", status: { options } } },
    });
    expect((res as { ok: boolean }).ok).toBe(true);
    expect(notionStub.dataSources.update.mock.calls[0][0]).toEqual({
      data_source_id: "ds-1",
      properties: { Stage: { type: "status", status: { options } } },
    });
  });

  it("rejects a group Notion does not have", async () => {
    const res = await dispatch("update_data_source", {
      data_source_id: "ds-1",
      properties: { Stage: { status: { options: [{ name: "Blocked", group: "Blocked" }] } } },
    });
    expect((res as { ok: boolean }).ok).toBe(false);
    expect((res as { error: { code: string } }).error.code).toBe("validation_error");
    expect(notionStub.dataSources.update).not.toHaveBeenCalled();
  });
});
