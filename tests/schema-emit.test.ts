import {
  BLOCK_INPUT_SCHEMA,
  COLUMN_LIST_BLOCK_REQUEST_SCHEMA,
  EMBED_BLOCK_REQUEST_SCHEMA,
  EQUATION_BLOCK_REQUEST_SCHEMA,
  SYNCED_BLOCK_REQUEST_SCHEMA,
  TAB_BLOCK_REQUEST_SCHEMA,
  TEXT_BLOCK_REQUEST_SCHEMA,
} from "../src/schema/blocks.js";
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { emitJsonSchema, registerSharedRef } from "../src/schema/emit.js";

describe("emitJsonSchema", () => {
  it("emits draft-7 JSON Schema for a flat object", () => {
    const schema = z.object({ name: z.string(), age: z.number().optional() });
    const json = emitJsonSchema(schema);
    expect(json.type).toBe("object");
    expect((json.properties as any).name.type).toBe("string");
  });

  it("hoists a registered shared sub-schema into $defs and uses $ref at sites", () => {
    const Inner = z.object({ id: z.string(), label: z.string() });
    registerSharedRef("widget", Inner);

    const Outer = z.object({
      a: Inner,
      b: Inner,
      c: z.string(),
    });
    const json = emitJsonSchema(Outer);
    expect(json.$defs).toBeDefined();
    expect((json.$defs as any).widget).toBeDefined();
    const props = json.properties as any;
    expect(props.a).toEqual({ $ref: "#/$defs/widget" });
    expect(props.b).toEqual({ $ref: "#/$defs/widget" });
    expect(props.c.type).toBe("string");
  });
});

describe("emitJsonSchema $defs bodies", () => {
  it("gives a definition a real body, not a $ref to itself", () => {
    const Inner = z.object({ id: z.string(), label: z.string() });
    registerSharedRef("gadget", Inner);

    const json = emitJsonSchema(z.object({ a: Inner, b: Inner }));
    const body = (json.$defs as any).gadget;
    expect(body.$ref).toBeUndefined();
    expect(body.type).toBe("object");
    expect(Object.keys(body.properties)).toEqual(["id", "label"]);
  });

  it("resolves a nested shared ref inside a definition body", () => {
    const Leaf = z.object({ url: z.string() });
    const Branch = z.object({ leaf: Leaf, name: z.string() });
    registerSharedRef("leaf", Leaf);
    registerSharedRef("branch", Branch);

    const json = emitJsonSchema(z.object({ x: Branch }));
    const defs = json.$defs as any;
    expect(defs.branch.$ref).toBeUndefined();
    expect(defs.branch.properties.leaf).toEqual({ $ref: "#/$defs/leaf" });
    expect(defs.leaf.properties.url.type).toBe("string");
  });
});

describe("BLOCK_INPUT_SCHEMA", () => {
  it("takes any block whose body matches its type", () => {
    for (const block of [
      { type: "paragraph", paragraph: { rich_text: [] } },
      { type: "image", image: { type: "file_upload", file_upload: { id: "x" } } },
      // A type this server has no zod schema for still passes.
      { type: "table", table: { table_width: 2 } },
    ]) {
      expect(BLOCK_INPUT_SCHEMA.safeParse(block).success).toBe(true);
    }
  });

  it("rejects a misspelled type and names the missing body", () => {
    const res = BLOCK_INPUT_SCHEMA.safeParse({ type: "parragraph", text: "x" });
    expect(res.success).toBe(false);
    expect(res.error!.issues[0].message).toContain('no "parragraph" body');
  });

  it("rejects a block with no type", () => {
    expect(BLOCK_INPUT_SCHEMA.safeParse({ paragraph: {} }).success).toBe(false);
  });
});

describe("tabs and modern layout block schemas", () => {
  it("validates native tab blocks with paragraph items and nested children", () => {
    const tab = {
      type: "tab",
      tab: {
        children: [
          {
            type: "paragraph",
            paragraph: {
              rich_text: [{ type: "text", text: { content: "Summary" } }],
              icon: { type: "emoji", emoji: "📋" },
              children: [{ type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: "Body" } }] } }],
            },
          },
        ],
      },
    };
    expect(TAB_BLOCK_REQUEST_SCHEMA.safeParse(tab).success).toBe(true);
    expect(TEXT_BLOCK_REQUEST_SCHEMA.safeParse(tab).success).toBe(true);
    expect(TAB_BLOCK_REQUEST_SCHEMA.safeParse({ type: "tab", tab: { children: [] } }).success).toBe(false);
  });

  it("validates column_list with asymmetric width_ratio and rejects sum > 1", () => {
    const okCols = {
      type: "column_list",
      column_list: {
        children: [
          { type: "column", column: { width_ratio: 0.3, children: [{ type: "equation", equation: { expression: "x^2" } }] } },
          { type: "column", column: { width_ratio: 0.7, children: [{ type: "divider", divider: {} }] } },
        ],
      },
    };
    expect(COLUMN_LIST_BLOCK_REQUEST_SCHEMA.safeParse(okCols).success).toBe(true);
    expect(
      COLUMN_LIST_BLOCK_REQUEST_SCHEMA.safeParse({
        type: "column_list",
        column_list: {
          children: [
            { type: "column", column: { width_ratio: 0.6, children: [] } },
            { type: "column", column: { width_ratio: 0.6, children: [] } },
          ],
        },
      }).success
    ).toBe(false);
    expect(
      COLUMN_LIST_BLOCK_REQUEST_SCHEMA.safeParse({
        type: "column_list",
        column_list: { children: [{ type: "column", column: { children: [] } }] },
      }).success
    ).toBe(false);
  });

  it("validates equation, synced_block, and file_upload/url embed blocks", () => {
    expect(
      EQUATION_BLOCK_REQUEST_SCHEMA.safeParse({ type: "equation", equation: { expression: "E = mc^2" } }).success
    ).toBe(true);
    expect(
      SYNCED_BLOCK_REQUEST_SCHEMA.safeParse({
        type: "synced_block",
        synced_block: { synced_from: null, children: [] },
      }).success
    ).toBe(true);
    expect(
      SYNCED_BLOCK_REQUEST_SCHEMA.safeParse({
        type: "synced_block",
        synced_block: { synced_from: { block_id: "blk-1" }, children: [{ type: "paragraph" }] },
      }).success
    ).toBe(false);
    expect(
      EMBED_BLOCK_REQUEST_SCHEMA.safeParse({
        type: "embed",
        embed: { url: "javascript:alert(1)" },
      }).success
    ).toBe(false);
    expect(
      EMBED_BLOCK_REQUEST_SCHEMA.safeParse({
        type: "embed",
        embed: { type: "file_upload", file_upload: { id: "43833259-72ae-404e-8441-b6577f3159b4" } },
      }).success
    ).toBe(true);
  });
});

describe("active block input validation", () => {
  it("rejects malformed modern native types on the actual BLOCK_INPUT_SCHEMA", () => {
    for (const block of [
      { type: "tab", tab: { children: [] } },
      { type: "column_list", column_list: { children: [
        { type: "column", column: { children: [] } },
        { type: "column", column: { children: [{ type: "divider", divider: {} }] } },
      ] } },
      { type: "embed", embed: { url: "javascript:alert(1)" } },
      { type: "synced_block", synced_block: {
        synced_from: { block_id: "b-1" },
        children: [{ type: "divider", divider: {} }],
      } },
    ]) {
      expect(BLOCK_INPUT_SCHEMA.safeParse(block).success).toBe(false);
    }
  });

  it("preserves older and future Notion block types without a closed union", () => {
    for (const block of [
      { type: "table", table: { table_width: 2, children: [] } },
      { type: "bookmark", bookmark: { url: "https://example.org" } },
      { type: "video", video: { type: "external", external: { url: "https://example.org/a.mp4" } } },
      { type: "future_native", future_native: { feature: true } },
    ]) expect(BLOCK_INPUT_SCHEMA.safeParse(block).success).toBe(true);
  });

  it("enforces depth limits on recursive paragraph and callout roots", () => {
    for (const type of ["paragraph", "callout"] as const) {
      const chain = (count: number) => {
        let block: any = { type, [type]: { rich_text: [] } };
        for (let n = 0; n < count; n++)
          block = { type, [type]: { rich_text: [], children: [block] } };
        return block;
      };
      expect(BLOCK_INPUT_SCHEMA.safeParse(chain(12)).success).toBe(true);
      expect(BLOCK_INPUT_SCHEMA.safeParse(chain(13)).success).toBe(false);
    }
  });

  it("rejects programmatic cycles without confusing repeated siblings with cycles", () => {
    for (const type of ["paragraph", "callout"] as const) {
      const node: any = { type, [type]: { rich_text: [], children: [] } };
      node[type].children.push(node);
      expect(BLOCK_INPUT_SCHEMA.safeParse(node).success).toBe(false);
      const nested: any = { type, [type]: { rich_text: [], children: [] } };
      nested[type].children.push(node);
      expect(BLOCK_INPUT_SCHEMA.safeParse(nested).success).toBe(false);
      const shared = { type: "paragraph", paragraph: { rich_text: [] } };
      expect(BLOCK_INPUT_SCHEMA.safeParse({
        type, [type]: { rich_text: [], children: [shared, shared] }
      }).success).toBe(true);
    }
  });

  it.each(["paragraph", "callout", "bulleted_list_item"] as const)(
    "rejects invalid native descendants below a %s root", (type) => {
      const block = { type, [type]: { rich_text: [], children: [
        { type: "toggle", toggle: { rich_text: [], children: [
          { type: "embed", embed: { url: "javascript:alert(1)" } },
        ] } },
      ] } };
      expect(BLOCK_INPUT_SCHEMA.safeParse(block).success).toBe(false);
    }
  );

  it("rejects a malformed nested required container before writing a parent", () => {
    const block = { type: "paragraph", paragraph: { rich_text: [], children: [
      { type: "tab", tab: { children: [] } },
    ] } };
    expect(BLOCK_INPUT_SCHEMA.safeParse(block).success).toBe(false);
  });

  it("rejects null native container bodies without throwing", () => {
    expect(BLOCK_INPUT_SCHEMA.safeParse({ type: "tab", tab: null }).success).toBe(false);
  });

  it("keeps legacy list-item overflow available for chunked writes", () => {
    const legacy = { type: "bulleted_list_item",
      bulleted_list_item: { rich_text: [], children: Array.from({ length: 150 }, () =>
        ({ type: "paragraph", paragraph: { rich_text: [] } })) } };
    expect(BLOCK_INPUT_SCHEMA.safeParse(legacy).success).toBe(true);
  });

  it("permits file_upload icons on callout blocks", () => {
    const parsed = TEXT_BLOCK_REQUEST_SCHEMA.safeParse({
      type: "callout",
      callout: { rich_text: [],
        icon: { type: "file_upload", file_upload: { id: "43833259-72ae-404e-8441-b6577f3159b4" } } },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects deep native containers the writer cannot initialize", () => {
    const nested = {
      type: "tab", tab: { children: [
        { type: "paragraph", paragraph: { rich_text: [], children: [
          { type: "column_list", column_list: { children: [
            { type: "column", column: { children: [
              { type: "equation", equation: { expression: "x^2" } },
            ] } },
            { type: "column", column: { children: [
              { type: "divider", divider: {} },
            ] } },
          ] } },
        ] } },
      ] },
    };
    const result = BLOCK_INPUT_SCHEMA.safeParse(nested);
    expect(result.success).toBe(false);
  });
});

describe("nested block request safety", () => {
  it("rejects non-block children in new native containers", () => {
    const bad = [
      { type: "paragraph", paragraph: { rich_text: [], children: [null] } },
      { type: "callout", callout: { rich_text: [], children: ["not a block"] } },
      { type: "tab", tab: { children: [
        { type: "paragraph", paragraph: { rich_text: [], children: [17] } },
      ] } },
      { type: "column_list", column_list: { children: [
        { type: "column", column: { children: [{ unrelated: {} }] } },
        { type: "column", column: { children: [] } },
      ] } },
      { type: "synced_block", synced_block: {
        synced_from: null, children: [{ type: "paragraph" }],
      } },
    ];
    for (const block of bad) {
      expect(TEXT_BLOCK_REQUEST_SCHEMA.safeParse(block).success).toBe(false);
    }
  });

  it("bounds nested child arrays to the Notion 100-block request limit", () => {
    const children = Array.from({ length: 101 }, () =>
      ({ type: "divider", divider: {} }));
    expect(TEXT_BLOCK_REQUEST_SCHEMA.safeParse({
      type: "paragraph", paragraph: { rich_text: [], children },
    }).success).toBe(false);
  });

  it("rejects ambiguous embed input instead of silently dropping the upload", () => {
    expect(EMBED_BLOCK_REQUEST_SCHEMA.safeParse({
      type: "embed", embed: {
        url: "https://example.com",
        type: "file_upload", file_upload: { id: "43833259-72ae-404e-8441-b6577f3159b4" },
      },
    }).success).toBe(false);
  });
});
