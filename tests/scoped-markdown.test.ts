import { describe, expect, it, vi } from "vitest";
import { compileScopedMarkdownContext, ScopedMarkdownError } from "../src/utils/scoped-markdown.js";

const PAGE = "11111111-1111-1111-1111-111111111111";
const source = (markdown: string, extras = {}) => ({
  markdown, truncated: false, unknown_block_ids: [], ...extras,
});
const read = (markdown: string) => vi.fn().mockResolvedValue(source(markdown));
const args = (readMarkdown: ReturnType<typeof read>, headingText = "Decision") => ({
  pageId: PAGE, headingText, readMarkdown,
});

describe("get_page_section scoped Markdown source", () => {
  it("returns a unique heading and descendants without unrelated following sections", async () => {
    const get = read("# Project\nIntro\n## Decision\nEvidence A\n### Details\nMore\n## Next\nOther");
    const packet = await compileScopedMarkdownContext(args(get));
    expect(packet.content).toBe("## Decision\nEvidence A\n### Details\nMore");
    expect(packet.heading_level).toBe(2);
    expect(packet.markdown_snapshot_verified).toBe(true);
    expect(packet.native_block_provenance_verified).toBe(false);
    expect(packet.attachment_bytes_verified).toBe(false);
    expect(packet.read_count).toBe(2);
    expect(get).toHaveBeenCalledTimes(2);
  });
  it("ignores headings inside code, blockquotes, and HTML comments", async () => {
    const text = [
      "# Main", "```md", "## Decision", "```",
      "> ## Decision", "<!--", "## Decision", "-->",
      "## Decision", "Actual", "## End", "Other",
    ].join("\n");
    const packet = await compileScopedMarkdownContext(args(read(text)));
    expect(packet.content).toBe("## Decision\nActual");
  });

  it("matches rendered inline heading text rather than Markdown punctuation", async () => {
    const packet = await compileScopedMarkdownContext(args(read("## **Decision**\nBody\n## End"), "Decision"));
    expect(packet.content).toBe("## **Decision**\nBody");
  });
  it("rejects duplicate headings unless depth uniquely identifies one", async () => {
    const text = "# Decision\nRoot\n## Decision\nInner";
    await expect(compileScopedMarkdownContext(args(read(text)))).rejects.toMatchObject({ code: "ambiguous_heading" });
    const packet = await compileScopedMarkdownContext({ ...args(read(text)), headingLevel: 2 });
    expect(packet.content).toBe("## Decision\nInner");
  });
  it("rejects missing headings", async () => {
    await expect(compileScopedMarkdownContext(args(read("# Other\nText")))).rejects.toMatchObject({ code: "heading_not_found" });
  });
  it.each([
    ["truncated", { truncated: true }],
    ["unknown blocks", { unknown_block_ids: ["b"] }],
    ["warnings", { content_warnings: [{ code: "partial", message: "unknown" }] }],
  ])("fails closed on %s source", async (_name, extra) => {
    const get = vi.fn().mockResolvedValue(source("## Decision\nBody", extra));
    await expect(compileScopedMarkdownContext(args(get))).rejects.toBeInstanceOf(ScopedMarkdownError);
  });
  it("rejects modified source between its two complete reads", async () => {
    const get = vi.fn().mockResolvedValueOnce(source("## Decision\nVersion 1"))
      .mockResolvedValueOnce(source("## Decision\nVersion 2"));
    await expect(compileScopedMarkdownContext(args(get))).rejects.toMatchObject({ code: "source_changed_during_read" });
  });

  it("enforces bounded page and section sizes", async () => {
    const get = read("## Decision\nLong body");
    await expect(compileScopedMarkdownContext({ ...args(get), maxChars: 5 }))
      .rejects.toMatchObject({ code: "section_too_large" });
    const huge = read("## Decision\n" + "x".repeat(1_000_001));
    await expect(compileScopedMarkdownContext(args(huge))).rejects.toMatchObject({ code: "page_too_large" });
  });
  it("does not mistake a nested Markdown heading for a top-level heading", async () => {
    const packet = await compileScopedMarkdownContext(args(read(
      "# Main\n> ## Decision\n## Decision\nActual\n## Done\nText"
    )));
    expect(packet.content).toBe("## Decision\nActual");
  });
  it.each([
    "# Main\n\n<callout icon=\"💡\">\nText\n\n## Decision\nNested\n\n</callout>\n\n## Decision\nActual",
    "## Decision\nBody\n\n<h2 color=\"blue\">\nNext\n</h2>\n\nUnrelated",
    "## Decision\nBody\n\n<toggle heading=\"h2\">\nNext\n\nChildren\n</toggle>",
    "## Decision\nBody\n\n<unknown url=\"x\" alt=\"bookmark\" />",
  ])("refuses native structures that GFM cannot reliably scope", async (text) => {
    await expect(compileScopedMarkdownContext(args(read(text))))
      .rejects.toMatchObject({ code: "unsupported_heading_structure" });
  });

  it.each([
    "## Decision\nPrefix <callout>\n## Nested\n</callout>\n## Next",
    "## Decision\n<!-- comment --> <toggle>\n## Nested\n</toggle>",
    "## Decision\n- item <div>\n  child\n## Next",
    "## Decision\n> inline <section>\n## Next",
    "## <span>Decision</span>\nBody",
  ])("rejects inline or nested raw HTML, not just root HTML nodes", async (markdown) => {
    const get = read(markdown);
    await expect(compileScopedMarkdownContext(args(get)))
      .rejects.toMatchObject({ code: "unsupported_heading_structure" });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["missing", "# Other\nBody", "heading_not_found"],
    ["ambiguous", "## Decision\nA\n## Decision\nB", "ambiguous_heading"],
    ["oversized", "## Decision\nBody", "section_too_large"],
  ])("does not perform a second read for %s selections", async (_case, markdown, code) => {
    const get = read(markdown);
    await expect(compileScopedMarkdownContext({ ...args(get), maxChars: 8 }))
      .rejects.toMatchObject({ code });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("does not treat native tags in fenced code as source boundaries", async () => {
    const packet = await compileScopedMarkdownContext(args(read(
      "## Decision\n```html\n<callout>\n</callout>\n```\n## End"
    )));
    expect(packet.content).toBe("## Decision\n```html\n<callout>\n</callout>\n```");
  });

  it("rejects invalid selectors", async () => {
    const get = read("## Decision\nText");
    await expect(compileScopedMarkdownContext({ ...args(get), headingText: "" }))
      .rejects.toMatchObject({ code: "invalid_heading" });
    await expect(compileScopedMarkdownContext({ ...args(get), headingLevel: 7 }))
      .rejects.toMatchObject({ code: "invalid_level" });
  });
});
