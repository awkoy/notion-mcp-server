// Read-only, generic heading-scoped Notion Markdown. This is NOT native block
// provenance: every call fetches complete page Markdown twice, then slices it.
import { createHash } from "node:crypto";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Heading, PhrasingContent, Root } from "mdast";

export class ScopedMarkdownError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "ScopedMarkdownError";
  }
}

export type MarkdownSource = {
  markdown: string;
  truncated: boolean;
  unknown_block_ids: string[];
  content_warnings?: readonly unknown[];
};

const parser = unified().use(remarkParse).use(remarkGfm);
const sha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

function headingTextOf(nodes: readonly PhrasingContent[]): string {
  return nodes.map((node) => {
    if (node.type === "image") return node.alt ?? "";
    // Raw HTML in a heading is not necessarily visible text (comments, tags,
    // Notion-specific markup). Never claim an exact rendered-text match.
    if (node.type === "html") {
      throw new ScopedMarkdownError("unsupported_heading_structure",
        "Cannot determine visible heading text containing raw HTML.");
    }
    if ("value" in node && typeof node.value === "string") return node.value;
    if ("children" in node && Array.isArray(node.children)) {
      return headingTextOf(node.children as PhrasingContent[]);
    }
    return "";
  }).join("").replace(/\s+/g, " ").trim();
}

type HeadingPosition = { text: string; level: number; offset: number };
function pageHeadings(markdown: string): HeadingPosition[] {
  const document = parser.parse(markdown) as Root;
  // GFM cannot establish native Notion container boundaries. Raw HTML may
  // occur inline or nested in lists/quotes, not only in root HTML nodes.
  // Conservatively reject any non-comment HTML rather than silently treating
  // an unrecognized container as ordinary Markdown. Code nodes remain safe.
  const hasUnsupportedHtml = (node: { type: string; value?: unknown; children?: unknown }): boolean => {
    if (node.type === "code" || node.type === "inlineCode") return false;
    if (node.type === "html" && typeof node.value === "string") {
      const withoutComments = node.value.replace(/<!--[\s\S]*?-->/g, "");
      if (withoutComments.trim().length > 0) return true;
    }
    return Array.isArray(node.children) && node.children.some((child) =>
      !!child && typeof child === "object" && "type" in child &&
      hasUnsupportedHtml(child as { type: string; value?: unknown; children?: unknown }));
  };
  if (document.children.some(hasUnsupportedHtml)) {
    throw new ScopedMarkdownError("unsupported_heading_structure",
      "Cannot establish heading boundaries with raw HTML; use an unscoped Markdown or native block read.");
  }
  // Ordinary top-level Markdown headings count; code and quoted headings do not.
  return document.children.filter((node): node is Heading => node.type === "heading")
    .map((node) => ({
      text: headingTextOf(node.children),
      level: node.depth,
      offset: node.position?.start.offset ?? -1,
    }));
}

function completeSource(value: MarkdownSource): string {
  if (!value || typeof value.markdown !== "string" ||
      value.truncated !== false || !Array.isArray(value.unknown_block_ids) ||
      value.unknown_block_ids.length !== 0 ||
      (value.content_warnings?.length ?? 0) !== 0) {
    throw new ScopedMarkdownError("incomplete_page",
      "Complete Notion Markdown is required; truncated, unknown or warned content is not accepted.");
  }
  if (value.markdown.length > 1_000_000) {
    throw new ScopedMarkdownError("page_too_large",
      "Page exceeds the bounded full-source limit; narrow through another supported source operation.");
  }
  return value.markdown;
}

export async function compileScopedMarkdownContext({
  pageId, headingText, readMarkdown, headingLevel, maxChars = 100_000,
}: {
  pageId: string;
  headingText: string;
  readMarkdown: (pageId: string) => Promise<MarkdownSource>;
  headingLevel?: number;
  maxChars?: number;
}) {
  if (!pageId.trim() || typeof readMarkdown !== "function") {
    throw new ScopedMarkdownError("invalid_request", "Page and Markdown reader are required.");
  }
  if (!headingText?.trim() || headingText.length > 180 || /[\r\n]/.test(headingText)) {
    throw new ScopedMarkdownError("invalid_heading", "Select one nonempty heading of at most 180 characters.");
  }

  if (headingLevel !== undefined &&
      (!Number.isInteger(headingLevel) || headingLevel < 1 || headingLevel > 6)) {
    throw new ScopedMarkdownError("invalid_level", "Heading level must be 1 through 6.");
  }
  if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 100_000) {
    throw new ScopedMarkdownError("invalid_limit", "Maximum returned characters must be 1 through 100000.");
  }
  const first = completeSource(await readMarkdown(pageId));
  // Validate scope and output size before paying for a second full-page read.
  // Never return successful content without re-reading and comparing below.
  const headings = pageHeadings(first);
  if (headings.some((h) => h.offset < 0)) {
    throw new ScopedMarkdownError("unpositioned_heading", "Cannot establish a complete section boundary.");
  }
  const target = headingText.trim().replace(/\s+/g, " ");
  const matches = headings.filter((h) =>
    h.text === target && (headingLevel === undefined || h.level === headingLevel));
  if (!matches.length) {
    throw new ScopedMarkdownError("heading_not_found", "The exact top-level heading was not found.");
  }
  if (matches.length !== 1) {
    throw new ScopedMarkdownError("ambiguous_heading",
      "Multiple matching headings found; select a unique heading or heading level.");
  }

  const selected = matches[0];
  const following = headings.find((h) =>
    h.offset > selected.offset && h.level <= selected.level);
  const content = first.slice(selected.offset, following?.offset ?? first.length).trimEnd();
  if (content.length > maxChars) {
    throw new ScopedMarkdownError("section_too_large",
      "The selected section exceeds max_chars; read a narrower section.");
  }
  const second = completeSource(await readMarkdown(pageId));
  if (first !== second) {
    throw new ScopedMarkdownError("source_changed_during_read",
      "Two complete Markdown snapshots differed; do not use a stale selection.");
  }
  return {
    page_id: pageId,
    heading_text: selected.text,
    heading_level: selected.level,
    content,
    content_sha256: sha256(content),
    full_page_sha256: sha256(first),
    read_count: 2,
    markdown_snapshot_verified: true,
    native_block_provenance_verified: false,
    attachment_bytes_verified: false,
    source_completeness: "two_equal_complete_markdown_reads",
    caveat: "Text-only snapshot equality. Not native block provenance, independent attachment verification, permissions, or transactional point-in-time consistency.",
  };
}
