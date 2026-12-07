import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const notionStub = {
  dataSources: { retrieve: vi.fn() },
  pages: {
    create: vi.fn(),
    retrieve: vi.fn(),
    update: vi.fn(),
  },
};

vi.mock("../src/services/notion.js", () => ({
  getClient: async () => notionStub,
}));

import { initOperations } from "../src/operations/index.js";
import { dispatch } from "../src/dispatch/index.js";
import { ICON_SCHEMA } from "../src/schema/icon.js";

beforeAll(async () => {
  await initOperations();
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  delete process.env.NOTION_BLOCKED_OPERATIONS;
});

describe("native icons and page presentation parity", () => {
  it("accepts all 5 official Notion icon types on ICON_SCHEMA", () => {
    const icons = [
      { type: "emoji", emoji: "⚖️" },
      { type: "custom_emoji", custom_emoji: { id: "emo-1", name: "scale" } },
      { type: "icon", icon: { name: "gavel", color: "blue" } },
      { type: "external", external: { url: "https://example.com/icon.png" } },
      { type: "file_upload", file_upload: { id: "43833259-72ae-404e-8441-b6577f3159b4" } },
    ] as const;

    for (const ic of icons) {
      expect(ICON_SCHEMA.safeParse(ic).success).toBe(true);
    }
  });

  it("requires HTTPS for external icon URLs", () => {
    expect(ICON_SCHEMA.safeParse({
      type: "external", external: { url: "http://example.com/icon.png" }
    }).success).toBe(false);
    expect(ICON_SCHEMA.safeParse({
      type: "external", external: { url: "https://example.com/icon.png" }
    }).success).toBe(true);
  });

  it("never forwards read-only custom emoji response metadata on writes", async () => {
    notionStub.pages.update.mockResolvedValue({
      object: "page", id: "p-1", parent: { type: "page_id", page_id: "p-root" },
      properties: {}
    });
    const icon = { type: "custom_emoji",
      custom_emoji: { id: "ce-1", name: "Case", url: "https://example.com/emoji.png" } };
    const result = await dispatch("update_page", { page_id: "p-1", icon });
    expect(result).toMatchObject({ ok: true });
    expect(notionStub.pages.update).toHaveBeenCalledWith(expect.objectContaining({
      icon: { type: "custom_emoji", custom_emoji: { id: "ce-1" } }
    }));
    expect(notionStub.pages.update.mock.calls[0][0].icon.custom_emoji).toEqual({ id: "ce-1" });
  });

  it.each([
    { markdown: "Hello" },
    { children: [{ type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: "Hello" } }] } }] },
  ])("treats explicit template none as no template and preserves body: %j", async (body) => {
    notionStub.pages.create.mockResolvedValue({
      object: "page", id: "p-new", url: "https://notion.so/p-new",
      parent: { type: "page_id", page_id: "p-root" }, properties: {},
    });
    const result = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" }, title: "New",
      template: { type: "none" }, ...body,
    });
    expect(result.ok).toBe(true);
    expect(notionStub.pages.create).toHaveBeenCalledTimes(1);
    const sent = notionStub.pages.create.mock.calls[0][0];
    expect(sent).not.toHaveProperty("template");
    expect(sent.children).toHaveLength(1);
    expect(sent.children[0].paragraph.rich_text[0].text.content).toBe("Hello");
  });

  it.each(["none", "default"] as const)("rejects conflicting template ID with %s", async (type) => {
    const result = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" }, title: "New",
      template: { type, template_id: "template-1" },
    });
    expect(result.ok).toBe(false);
    expect(notionStub.pages.create).not.toHaveBeenCalled();
  });

  it("updates page icon, cover, lock state, and template via update_page", async () => {
    notionStub.pages.update.mockResolvedValue({
      object: "page",
      id: "p-1",
      url: "https://notion.so/p-1",
      parent: { type: "page_id", page_id: "p-root" },
      icon: { type: "icon", icon: { name: "gavel", color: "blue" } },
      properties: {
        title: { id: "title", type: "title", title: [{ plain_text: "Case Home" }] },
      },
    } as any);

    const res = await dispatch("update_page", {
      page_id: "p-1",
      icon: { type: "icon", icon: { name: "gavel", color: "blue" } },
      cover: { type: "external", external: { url: "https://example.com/banner.png" } },
      is_locked: true,
      template: { type: "default", timezone: "America/Chicago" },
    });

    expect(res).toMatchObject({ ok: true, data: { id: "p-1", icon: "icon" } });
    expect(notionStub.pages.update).toHaveBeenCalledWith(
      expect.objectContaining({
        page_id: "p-1",
        icon: { type: "icon", icon: { name: "gavel", color: "blue" } },
        cover: { type: "external", external: { url: "https://example.com/banner.png" } },
        is_locked: true,
        template: { type: "default", timezone: "America/Chicago" },
      })
    );
  });

  it("refuses an update_page request with no changes before PATCH", async () => {
    const res = await dispatch("update_page", { page_id: "p-1" });
    expect(res).toMatchObject({ ok: false, error: { code: "no_updates" } });
    expect(notionStub.pages.update).not.toHaveBeenCalled();
  });

  it.each([
    { properties: {} },
    { erase_content: false },
    { properties: {}, erase_content: false },
    { notifications: { mode: "silent" } },
    { filter_properties: ["Status"] },
  ])("rejects syntactic no-op page updates before PATCH: %j", async (fields) => {
    const res = await dispatch("update_page", { page_id: "p-1", ...fields });
    expect(res).toMatchObject({ ok: false, error: { code: "no_updates" } });
    expect(notionStub.pages.update).not.toHaveBeenCalled();
  });

  it("forwards erase_content:true through the native update-page request", async () => {
    notionStub.pages.update.mockResolvedValue({
      object: "page", id: "p-1", properties: {},
      parent: { type: "page_id", page_id: "p-root" },
    });
    const res = await dispatch("update_page", { page_id: "p-1", erase_content: true });
    expect(res).toMatchObject({ ok: true });
    expect(notionStub.pages.update.mock.calls[0][0]).toMatchObject({
      page_id: "p-1", erase_content: true,
    });
  });

  it.each([
    { type: "icon", icon: { name: "gavel", color: "neon" } },
    { type: "external", external: { url: "file:///etc/passwd" } },
  ])("refuses unsupported icon input before issuing a request: %j", async (icon) => {
    const res = await dispatch("update_page", { page_id: "p-1", icon });
    expect(res).toMatchObject({ ok: false });
    expect(notionStub.pages.update).not.toHaveBeenCalled();
  });

  it("blocks update_page erase_content=true when NOTION_BLOCKED_OPERATIONS includes destructive", async () => {
    process.env.NOTION_BLOCKED_OPERATIONS = "destructive";
    const blocked = await dispatch("update_page", {
      page_id: "p-1",
      erase_content: true,
    });
    expect(blocked).toMatchObject({ ok: false, error: { code: "operation_not_allowed" } });
    expect(notionStub.pages.update).not.toHaveBeenCalled();

    notionStub.pages.update.mockResolvedValue({
      object: "page",
      id: "p-1",
      url: "https://notion.so/p-1",
      parent: { type: "page_id", page_id: "p-root" },
      properties: { title: { id: "title", type: "title", title: [{ plain_text: "Home" }] } },
    } as any);
    const allowed = await dispatch("update_page", { page_id: "p-1", is_locked: false });
    expect(allowed).toMatchObject({ ok: true });
  });

  it("forwards position on create_page under page_id parents", async () => {
    notionStub.pages.create.mockResolvedValue({
      object: "page",
      id: "p-new",
      url: "https://notion.so/p-new",
      parent: { type: "page_id", page_id: "p-root" },
      properties: { title: { id: "title", type: "title", title: [{ plain_text: "Positioned" }] } },
    } as any);
    const res = await dispatch("create_page", {
      parent: { type: "page_id", page_id: "p-root" },
      title: "Positioned",
      icon: { type: "custom_emoji", custom_emoji: { id: "ce-1" } },
      position: { type: "page_start" },
    });
    expect(res).toMatchObject({ ok: true, data: { id: "p-new" } });
    expect(notionStub.pages.create).toHaveBeenCalledWith(
      expect.objectContaining({
        position: { type: "page_start" },
        icon: { type: "custom_emoji", custom_emoji: { id: "ce-1" } },
      })
    );
  });
});

describe("create_page position parent validation", () => {
  it.each([
    { type: "data_source_id", data_source_id: "source-1" },
    { type: "database_id", database_id: "db-1" },
  ])("refuses position when parent is $type", async (parent) => {
    notionStub.pages.create.mockResolvedValue({
      object: "page", id: "unexpected", url: "https://notion.so/unexpected",
      parent, properties: {},
    });
    const result = await dispatch("create_page", {
      parent,
      title: "Unexpected positioned row",
      position: { type: "page_start" },
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "position_parent_invalid" },
    });
    expect(notionStub.pages.create).not.toHaveBeenCalled();
  });
});
