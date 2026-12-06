import { describe, expect, it } from "vitest";
import { EXTERNAL_ICON_SCHEMA } from "../src/schema/icon.js";
import { PAGE_COVER_SCHEMA } from "../src/schema/page-cover.js";
import { z } from "zod";

describe("external presentation URL validation contract", () => {
  it("advertises syntax validation, not a public-host determination", () => {
    for (const schema of [EXTERNAL_ICON_SCHEMA, PAGE_COVER_SCHEMA]) {
      const emitted = JSON.stringify(z.toJSONSchema(schema));
      expect(emitted).toContain("HTTPS URL without embedded credentials");
      expect(emitted).toContain("Public reachability is not verified");
      expect(emitted).not.toContain("Public HTTPS URL");
      expect(schema.safeParse({ type: "external", external: { url: "https://example.com/icon.png" } }).success).toBe(true);
      for (const url of ["http://example.com/icon.png", "https://user:pass@example.com/icon.png"]) {
        expect(schema.safeParse({ type: "external", external: { url } }).success).toBe(false);
      }
    }
  });
});
