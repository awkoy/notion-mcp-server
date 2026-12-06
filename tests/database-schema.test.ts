import { describe, expect, it } from "vitest";
import { emitJsonSchema } from "../src/schema/emit.js";
import {
  DATABASE_PROPERTY_SCHEMA,
  RELATION_DB_PROPERTY_SCHEMA,
  ROLLUP_DB_PROPERTY_SCHEMA,
  STATUS_DB_PROPERTY_SCHEMA,
} from "../src/schema/database.js";

describe("relation database property schema", () => {
  it("accepts a data-source relation target", () => {
    const value = {
      type: "relation" as const,
      relation: {
        data_source_id: "data-source-id",
        single_property: {},
      },
    };

    expect(RELATION_DB_PROPERTY_SCHEMA.parse(value)).toEqual(value);
  });

  it("emits data_source_id instead of the legacy database_id", () => {
    const json = emitJsonSchema(RELATION_DB_PROPERTY_SCHEMA) as any;
    const relation = json.properties.relation;

    expect(relation.properties.data_source_id).toMatchObject({ type: "string" });
    expect(relation.properties.database_id).toBeUndefined();
    expect(relation.required).toContain("data_source_id");
  });

  it.each(["synced_property_name", "synced_property_id"])(
    "refuses unsupported top-level %s rather than silently making a one-way relation",
    (key) => {
      const result = RELATION_DB_PROPERTY_SCHEMA.safeParse({
        type: "relation",
        relation: { data_source_id: "ds-target", [key]: "Backlinks" },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.message.includes("inside dual_property"))).toBe(true);
      }
    }
  );

  it("rejects single_property combined with dual_property and accepts the omitted type default", () => {
    expect(RELATION_DB_PROPERTY_SCHEMA.safeParse({
      type: "relation",
      relation: { data_source_id: "ds-target", type: "single_property", dual_property: {} },
    }).success).toBe(false);
    expect(RELATION_DB_PROPERTY_SCHEMA.parse({
      type: "relation", relation: { data_source_id: "ds-target" },
    }).relation).toEqual({ data_source_id: "ds-target", single_property: {} });
  });

  it("rejects reciprocal dual_property when its directionality type is absent", () => {
    for (const dual_property of [{}, { synced_property_name: "Backlinks" }]) {
      const result = RELATION_DB_PROPERTY_SCHEMA.safeParse({
        type: "relation",
        relation: { data_source_id: "ds-target", dual_property },
      });
      expect(result.success).toBe(false);
    }
    // Keep the existing one-way omission contract unchanged.
    expect(RELATION_DB_PROPERTY_SCHEMA.parse({
      type: "relation", relation: { data_source_id: "ds-target" }
    }).relation).toEqual({ data_source_id: "ds-target", single_property: {} });
  });

  it("rejects both identifiers for the same reciprocal property", () => {
    expect(RELATION_DB_PROPERTY_SCHEMA.safeParse({
      type: "relation", relation: { data_source_id: "ds-target",
        type: "dual_property", dual_property: {
          synced_property_name: "Backlinks", synced_property_id: "different-id",
        },
      },
    }).success).toBe(false);
  });

  it("accepts dual_property reciprocal relations and rejects conflicting markers", () => {
    const dual = {
      type: "relation" as const,
      relation: {
        data_source_id: "ds-target",
        type: "dual_property" as const,
        dual_property: { synced_property_name: "Backlinks" },
      },
    };
    expect(RELATION_DB_PROPERTY_SCHEMA.parse(dual)).toEqual(dual);
    expect(
      RELATION_DB_PROPERTY_SCHEMA.parse({
        type: "relation",
        relation: { data_source_id: "ds-target" },
      })
    ).toEqual({
      type: "relation",
      relation: { data_source_id: "ds-target", single_property: {} },
    });
    expect(
      RELATION_DB_PROPERTY_SCHEMA.safeParse({
        type: "relation",
        relation: { data_source_id: "ds-target", type: "dual_property" },
      }).success
    ).toBe(false);
    expect(
      RELATION_DB_PROPERTY_SCHEMA.safeParse({
        type: "relation",
        relation: {
          data_source_id: "ds-target",
          single_property: {},
          dual_property: {},
        },
      }).success
    ).toBe(false);
  });
});

describe("rollup database property schema", () => {
  it("accepts name-only or id-only property pairs without requiring all four fields", () => {
    expect(
      ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
        type: "rollup",
        rollup: {
          relation_property_name: "Filings",
          rollup_property_name: "Exhibit Count",
          function: "sum",
        },
      }).success
    ).toBe(true);
    expect(
      ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
        type: "rollup",
        rollup: {
          relation_property_id: "rel_1",
          rollup_property_id: "prop_2",
          function: "count_values",
        },
      }).success
    ).toBe(true);
    expect(
      ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
        type: "rollup",
        rollup: { relation_property_name: "Filings", function: "count" },
      }).success
    ).toBe(false);
  });
});

describe("rollup selector ambiguity", () => {
  it("rejects simultaneous name and ID selectors for one rollup field", () => {
    const base = { type: "rollup", rollup: {
      relation_property_name: "Cases", rollup_property_name: "Title", function: "count"
    } };
    expect(ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
      ...base, rollup: { ...base.rollup, relation_property_id: "mismatch" }
    }).success).toBe(false);
    expect(ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
      ...base, rollup: { ...base.rollup, rollup_property_id: "mismatch" }
    }).success).toBe(false);
    expect(ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
      type: "rollup", rollup: { relation_property_id: "rel-1",
        rollup_property_name: "Title", function: "count" }
    }).success).toBe(true);
  });

});

describe("rollup mixed name and ID requests", () => {
  it("accepts mixed relation and target selectors", () => {
    const result = ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
      type: "rollup",
      rollup: {
        relation_property_id: "rel_1",
        rollup_property_name: "Title",
        function: "count",
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a missing relation selector even if the target is present", () => {
    const result = ROLLUP_DB_PROPERTY_SCHEMA.safeParse({
      type: "rollup",
      rollup: { rollup_property_id: "title_id", function: "count" },
    });
    expect(result.success).toBe(false);
  });
});

describe("status database property schema", () => {
  // Inferring `type` from the body key only works for types in the union.
  it("is a property type a definition can take, with Notion's default options", () => {
    expect(DATABASE_PROPERTY_SCHEMA.parse({ status: {} })).toEqual({ type: "status", status: {} });
    expect(DATABASE_PROPERTY_SCHEMA.parse({ type: "status" })).toEqual({ type: "status", status: {} });
  });

  it("accepts options with a color, description and group", () => {
    const value = {
      type: "status" as const,
      status: {
        options: [
          { name: "Backlog", color: "gray" as const, group: "To-do" as const },
          { name: "Review", description: "Waiting on a reviewer", group: "In progress" as const },
          { name: "Shipped", group: "Complete" as const },
          { id: "abc", name: "Renamed" },
          { id: "def", color: "red" as const },
        ],
      },
    };
    expect(STATUS_DB_PROPERTY_SCHEMA.parse(value)).toEqual(value);
  });

  it("rejects an option with neither a name nor an id", () => {
    const res = DATABASE_PROPERTY_SCHEMA.safeParse({ status: { options: [{ color: "red" }] } });
    expect(res.success).toBe(false);
  });

  it("rejects a group outside To-do, In progress and Complete", () => {
    const res = DATABASE_PROPERTY_SCHEMA.safeParse({ status: { options: [{ name: "X", group: "Done" }] } });
    expect(res.success).toBe(false);
  });

  it("emits the group names as an enum", () => {
    const json = emitJsonSchema(STATUS_DB_PROPERTY_SCHEMA) as any;
    const option = json.properties.status.properties.options.items;
    expect(option.properties.group.enum).toEqual(["To-do", "In progress", "Complete"]);
    expect(option.required ?? []).not.toContain("name");
  });
});
