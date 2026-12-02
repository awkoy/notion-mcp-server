// A bounded, single-read selector for Notion-rendered Markdown. This is text
// scoping, not an independently verified native-block snapshot.
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Heading, PhrasingContent, Root } from "mdast";

export class ScopedMarkdownError extends Error {
  constructor(public readonly code: string, message: string, public readonly fix: string) {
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

type HeadingPosition = { text: string; level: number; offset: number };
const parser = unified().use(remarkParse).use(remarkGfm);

function visibleHeading(nodes: readonly PhrasingContent[]): string | undefined {
  let uncertain = false;
  const walk = (children: readonly PhrasingContent[]): string => children.map((node) => {
    if (node.type === "html") { uncertain = true; return ""; }
    if (node.type === "image") return node.alt ?? "";
    if ("value" in node && typeof node.value === "string") return node.value;
    if ("children" in node && Array.isArray(node.children))
      return walk(node.children as PhrasingContent[]);
    return "";
  }).join("");
  const raw = walk(nodes).replace(/\s+/g, " ").trim();
  if (uncertain) return undefined;
  // Selectors are capped at 180 characters; no need to process giant heading
  // attribute suffixes or run regexes over unbounded nonmatching headings.
  if (raw.length > 512) return raw;
  // Notion v1 renders heading options as trailing {color="blue"} or
  // {toggle="true"}. Remove only attribute-shaped suffixes, not prose braces.
  return raw.replace(/\s+\{[A-Za-z_][\w-]*=(?:"[^"]*"|'[^']*'|[^\s{}]+)(?:\s+[A-Za-z_][\w-]*=(?:"[^"]*"|'[^']*'|[^\s{}]+))*\}$/, "").trim();
}

function headings(markdown: string): HeadingPosition[] {
  const document = parser.parse(markdown) as Root;
  return document.children.filter((node): node is Heading => node.type === "heading")
    .map((node) => ({
      text: visibleHeading(node.children) ?? "",
      level: node.depth,
      offset: node.position?.start.offset ?? -1,
    }));
}

// Only the selected section is checked. A native table/toggle/callout in
// another section must not block an otherwise safe read.
function hasAmbiguousNativeHtml(markdown: string): boolean {
  const tree = parser.parse(markdown) as Root;
  const visit = (node: { type: string; value?: unknown; children?: unknown }): boolean => {
    if (node.type === "code" || node.type === "inlineCode") return false;
    if (node.type === "html" && typeof node.value === "string") {
      // Comments cannot change heading scope. Self-closing Notion mention
      // tags are inline metadata, not native block containers.
      // Linear comment removal. A repeatedly unmatched "<!--" sequence
      // must never cause quadratic scans on attacker-controlled page content.
      const raw = node.value;
      let pos = 0;
      let stripped = "";
      while (pos < raw.length) {
        const begin = raw.indexOf("<!--", pos);
        if (begin < 0) { stripped += raw.slice(pos); break; }
        stripped += raw.slice(pos, begin);
        const end = raw.indexOf("-->", begin + 4);
        if (end < 0) { stripped += raw.slice(begin); break; }
        pos = end + 3;
      }
      stripped = stripped.trim();
      if (stripped && !/^<mention(?:-[\w-]+)?\b[^>]*\/>$/.test(stripped)) return true;
    }
    return Array.isArray(node.children) && node.children.some((child) =>
      !!child && typeof child === "object" && "type" in child &&
      visit(child as { type: string; value?: unknown; children?: unknown }));
  };
  return tree.children.some(visit);
}

export function selectMarkdownSection(
  source: MarkdownSource, headingText: string, headingLevel?: number, maxChars = 100_000
): { markdown: string; heading_text: string; heading_level: number } {
  if (!headingText?.trim() || headingText.length > 180 || /[\r\n]/.test(headingText))
    throw new ScopedMarkdownError("invalid_heading", "Select one nonempty heading of at most 180 characters.", "Pass exact visible heading text.");
  if (headingLevel !== undefined && (!Number.isInteger(headingLevel) || headingLevel < 1 || headingLevel > 6))
    throw new ScopedMarkdownError("invalid_level", "Heading level must be 1 through 6.", "Pass heading_level 1..6 or omit it.");

  if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 100_000)
    throw new ScopedMarkdownError("invalid_limit", "max_chars must be 1..100000.", "Choose a bounded max_chars value.");
  if (!source || typeof source.markdown !== "string" || source.truncated !== false ||
      !Array.isArray(source.unknown_block_ids) || source.unknown_block_ids.length > 0 ||
      (source.content_warnings?.length ?? 0) > 0)
    throw new ScopedMarkdownError("incomplete_page",
      "Notion did not return complete Markdown; cannot establish reliable section boundaries.",
      "Use get_page_markdown without heading or read blocks directly to investigate missing content.");
  const text = source.markdown;
  if (text.length > 1_000_000)
    throw new ScopedMarkdownError("page_too_large", "Page exceeds the bounded parser input.",
      "Use native block reads for oversized pages.");
  const all = headings(text);
  if (all.some((h) => h.offset < 0))
    throw new ScopedMarkdownError("unpositioned_heading", "Markdown heading offsets are unavailable.",
      "Use an unscoped Markdown read or native block reads.");
  const target = headingText.trim().replace(/\s+/g, " ");
  const matches = all.filter((h) => h.text === target &&
    (headingLevel === undefined || h.level === headingLevel));
  if (!matches.length)
    throw new ScopedMarkdownError("heading_not_found", "The exact heading was not found.",
      "Check the visible heading spelling or heading_level.");
  if (matches.length > 1)
    throw new ScopedMarkdownError("ambiguous_heading", "Multiple matching headings were found.",
      "Select a unique heading or provide heading_level.");

  const selected = matches[0];
  const next = all.find((h) => h.offset > selected.offset && h.level <= selected.level);
  const section = text.slice(selected.offset, next?.offset ?? text.length).trimEnd();
  if (section.length > maxChars)
    throw new ScopedMarkdownError("section_too_large", "Selected section exceeds max_chars.",
      "Use a narrower heading or increase max_chars within the allowed limit.");
  if (hasAmbiguousNativeHtml(section))
    throw new ScopedMarkdownError("unsupported_heading_structure",
      "The selected section contains native HTML that could make heading boundaries ambiguous.",
      "Use an unscoped Markdown or block read for this section.");
  return { markdown: section, heading_text: selected.text, heading_level: selected.level };
}
