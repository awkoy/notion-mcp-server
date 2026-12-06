import { BLOCK_INPUT_SCHEMA } from "../src/schema/blocks.js";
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

import { VIEW_CONFIGURATION_SCHEMA } from "../src/schema/view-config.js";

describe("chart mutation schema parity", () => {
  it("advertises closed typed chart objects and a distinct discriminator-free legacy alternative", () => {
    const schema = emitJsonSchema(VIEW_CONFIGURATION_SCHEMA);
    const typed = (schema.anyOf as any[])[0];
    const chart = (typed.oneOf ?? typed.anyOf).find((s: any) => s.properties?.type?.const === "chart" || s.properties?.type?.enum?.includes("chart"));
    expect(chart.additionalProperties).toBe(false);
    expect(chart.required).toEqual(expect.arrayContaining(["type", "chart_type"]));
    const walk = (v: any) => {
      if (!v || typeof v !== "object") return;
      if (v.type === "object") expect(v.additionalProperties).toBe(false);
      for (const child of Object.values(v)) walk(child);
    };
    walk(chart);
    const legacy = (schema.anyOf as any[])[1];
    expect(legacy.additionalProperties).not.toBe(false);
    expect(legacy.properties.type).toBeDefined();
    expect(VIEW_CONFIGURATION_SCHEMA.safeParse({ type: "chart", chart_type: "bad" }).success).toBe(false);
    expect(VIEW_CONFIGURATION_SCHEMA.safeParse({ chart_type: "donut", provider_extension: true }).success).toBe(true);
  });
});