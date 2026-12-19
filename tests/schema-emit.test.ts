import { BLOCK_INPUT_SCHEMA, EMBED_BLOCK_REQUEST_SCHEMA } from "../src/schema/blocks.js";
import { describe, it, expect, vi } from "vitest";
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

describe("uploaded embed canonical input and permission", () => {
  const uploaded = { type: "embed", embed: { type: "file_upload", file_upload: { id: "fu" } } };
  it("requires operator enablement even in a nested structured block", () => {
    vi.stubEnv("NOTION_ALLOW_HTML_EMBEDS", "");
    try {
      expect(BLOCK_INPUT_SCHEMA.safeParse(uploaded).success).toBe(false);
      expect(BLOCK_INPUT_SCHEMA.safeParse({type:"paragraph",paragraph:{rich_text:[],children:[uploaded]}}).success).toBe(false);
      expect(BLOCK_INPUT_SCHEMA.safeParse({type:"paragraph",paragraph:{rich_text:[],children:[{embed:uploaded.embed}]}}).success).toBe(false);
      expect(BLOCK_INPUT_SCHEMA.safeParse({type:"paragraph",paragraph:{rich_text:[],children:[{paragraph:{rich_text:[],children:[{embed:uploaded.embed}]}}]}}).success).toBe(false);
      expect(BLOCK_INPUT_SCHEMA.safeParse({type:"embed",embed:{url:"https://example.com"}}).success).toBe(true);
      vi.stubEnv("NOTION_ALLOW_HTML_EMBEDS","true");
      expect(BLOCK_INPUT_SCHEMA.safeParse(uploaded).success).toBe(true);
      expect(EMBED_BLOCK_REQUEST_SCHEMA.safeParse({...uploaded,embed:{...uploaded.embed,url:"https://example.com"}}).success).toBe(false);
      expect(BLOCK_INPUT_SCHEMA.safeParse({...uploaded,embed:{...uploaded.embed,url:"https://example.com"}}).success).toBe(false);
    } finally { vi.unstubAllEnvs(); }
  });
});