import { describe, expect, it } from "vitest";
import { selectMarkdownSection } from "../src/utils/scoped-markdown.js";

const source = (markdown: string, extras = {}) => ({
  markdown, truncated: false, unknown_block_ids: [], ...extras,
});
const select = (markdown: string, heading = "Decision") =>
  selectMarkdownSection(source(markdown), heading);

describe("single-read Markdown heading selection", () => {
  it("returns a bounded heading and descendants without the next section", () => {
    const result = select("# Project\nIntro\n## Decision\nEvidence\n### Details\nMore\n## Data\nUnrelated");
    expect(result).toEqual({
      markdown: "## Decision\nEvidence\n### Details\nMore",
      heading_text: "Decision", heading_level: 2,
    });
  });

  it("ignores headings inside code, blockquotes and comments", () => {
    const markdown = ["# Main", "~~~md", "## Decision", "~~~",
      "> ## Decision", "<!--", "## Decision", "-->",
      "## Decision", "Actual", "## End"].join("\n");
    expect(select(markdown).markdown).toBe("## Decision\nActual");
  });

  it("matches visible Markdown heading text and strips Notion display attributes", () => {
    const first = select("## **Decision** {color=\"blue\"}\nBody\n## End");
    expect(first.heading_text).toBe("Decision");
    expect(first.markdown).toContain("## **Decision** {color=\"blue\"}");
    expect(select("## Decision {toggle=\"true\"}\nBody").heading_text).toBe("Decision");
    expect(select("## Decision {literal}\nBody", "Decision {literal}").heading_text)
      .toBe("Decision {literal}");
  });

  it("rejects duplicate rendered heading names, including attributes", () => {
    const markdown = "## Decision\nA\n## Decision {color=\"blue\"}\nB";
    expect(() => select(markdown)).toThrowError(
      expect.objectContaining({ code: "ambiguous_heading" }));
    const differentDepths = "# Decision\nRoot\n## Decision {toggle=\"true\"}\nInner";
    const chosen = selectMarkdownSection(source(differentDepths), "Decision", 2);
    expect(chosen.markdown).toContain("Inner");
  });

  it("permits native containers in unrelated sections but not the selected range", () => {
    const unrelated = "## Decision\nSafe\n## Data\n<table><tr><td>x</td></tr></table>";
    expect(select(unrelated).markdown).toBe("## Decision\nSafe");
    const overlap = "## Decision\nPrefix <callout>Nested</callout>\n## Data\nSafe";
    expect(() => select(overlap)).toThrowError(
      expect.objectContaining({ code: "unsupported_heading_structure" }));
  });

  it("rejects inline and nested native HTML without scanning unrelated sections", () => {
    const selected = "## Decision\n- a list with <div>markup</div>\n## Data";
    expect(() => select(selected)).toThrowError(
      expect.objectContaining({ code: "unsupported_heading_structure" }));
    expect(select("## Decision\n~~~html\n<callout>x</callout>\n~~~\n## Data").markdown)
      .toContain("<callout>x</callout>");
  });

  it("preserves inline self-closing Notion mentions", () => {
    expect(select('## Decision\nSee <mention-date start="2026-12-02"/>\n## Data').markdown)
      .toContain("mention-date");
  });

  it("rejects incomplete or missing source metadata", () => {
    for (const packet of [
      source("## Decision\nText", { truncated: true }),
      source("## Decision\nText", { unknown_block_ids: ["inaccessible"] }),
      source("## Decision\nText", { content_warnings: [{ code: "warning" }] }),
      { markdown: "## Decision\nText", truncated: false },
    ]) {
      expect(() => selectMarkdownSection(packet as any, "Decision")).toThrowError(
        expect.objectContaining({ code: "incomplete_page" }));
    }
  });

  it("rejects ambiguous or oversized requests with corrective metadata", () => {
    expect(() => selectMarkdownSection(source("## Decision\nText"), "", 2))
      .toThrowError(expect.objectContaining({ code: "invalid_heading" }));
    expect(() => selectMarkdownSection(source("## Decision\nText"), "Decision", 7))
      .toThrowError(expect.objectContaining({ code: "invalid_level" }));
    expect(() => selectMarkdownSection(source("## Decision\nText"), "Decision", undefined, 4))
      .toThrowError(expect.objectContaining({ code: "section_too_large" }));
  });

  it("rejects heading candidates inside containers opened in prior sections", () => {
    for (const tag of ["callout", "toggle", "details", "table"]) {
      const markdown = [
        "## Context", "Prelude <" + tag + ">", "## Decision", "Nested content",
        "## Next", "</" + tag + ">", "## Outside"
      ].join("\n");
      expect(() => select(markdown)).toThrowError(
        expect.objectContaining({ code: "unsupported_heading_structure" }));
    }
  });

  it("rejects fake closing tags inside quoted native-container attributes", () => {
    const markdown = `## Context\nPrelude <callout title="> </callout>">\n## Decision\nNested content\n## Next\n</callout>\n## Outside`;
    expect(() => select(markdown)).toThrowError(
      expect.objectContaining({ code: "unsupported_heading_structure" }));
  });

  it("does not confuse fenced code tags with native containers", () => {
    const markdown = "## Context\n~~~html\n<callout>\n~~~\n## Decision\nReal text\n## Next";
    expect(select(markdown).markdown).toBe("## Decision\nReal text");
  });

  it("fails closed on malformed content-warning metadata", () => {
    for (const warnings of [null, "", {}, "message", 7]) {
      expect(() => selectMarkdownSection(source("## Decision\nText",
        { content_warnings: warnings }), "Decision")).toThrowError(
          expect.objectContaining({ code: "incomplete_page" }));
    }
  });

  it("refuses a native table inside the selected section", () => {
    const markdown = "## Decision\n<table>\n<tr><td>Content</td></tr>\n</table>\n## Next";
    expect(() => select(markdown)).toThrowError(
      expect.objectContaining({ code: "unsupported_heading_structure" }));
  });
});
