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

function headings(document: Root): HeadingPosition[] {
  return document.children.filter((node): node is Heading => node.type === "heading")
    .map((node) => ({
      text: visibleHeading(node.children) ?? "",
      level: node.depth,
      offset: node.position?.start.offset ?? -1,
    }));
}

// Heading nodes may be emitted inside inline native HTML opened in an earlier
// section. Scan HTML *across the full AST* before trusting either boundary.
function crossesNativeHtmlBoundary(document: Root, boundaries: number[]): boolean {
  const tags: { offset: number; name: string; close: boolean }[] = [];
  const walk = (node: { type: string; value?: unknown; position?: { start: { offset?: number } }; children?: unknown }) => {
    if (node.type === "code" || node.type === "inlineCode") return;
    if (node.type === "html" && typeof node.value === "string") {
      const raw = node.value;
      // Scan once, preserving source offsets and respecting quoted attributes.
      // Regex searches for a comment/tag terminator can rescan malformed input
      // quadratically, and a quoted fake closing tag must never pop the stack.
      let cursor = 0;
      while (cursor < raw.length) {
        const start = raw.indexOf("<", cursor);
        if (start < 0) break;
        if (raw.startsWith("<!--", start)) {
          const end = raw.indexOf("-->", start + 4);
          if (end < 0) break;
          cursor = end + 3;
          continue;
        }
        cursor = start + 1;
        const close = raw[cursor] === "/";
        if (close) cursor++;
        const nameStart = cursor;
        if (!/[A-Za-z]/.test(raw[cursor] ?? "")) continue;
        cursor++;
        while (/[\w:-]/.test(raw[cursor] ?? "")) cursor++;
        const name = raw.slice(nameStart, cursor).toLowerCase();
        if (!/[\s/>]/.test(raw[cursor] ?? "")) continue;

        let quote = "";
        let lastNonSpace = "";
        while (cursor < raw.length) {
          const ch = raw[cursor];
          if (quote) {
            if (ch === quote) quote = "";
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === ">" || ch === "<") {
            break;
          } else if (!/\s/.test(ch)) {
            lastNonSpace = ch;
          }
          cursor++;
        }
        const complete = raw[cursor] === ">" && !quote;
        if (complete) cursor++;
        if (complete && (lastNonSpace === "/" ||
            /^(?:br|hr|img|input|meta|link|source|wbr)$/.test(name))) continue;
        // A malformed opening tag remains an uncertain boundary; a malformed
        // closing tag cannot clear an open container.
        if (!complete && close) continue;
        tags.push({ offset: (node.position?.start.offset ?? -1) + start, name, close });
      }
    }
    if (Array.isArray(node.children)) for (const child of node.children)
      if (child && typeof child === "object" && "type" in child) walk(child as typeof node);
  };
  for (const node of document.children) walk(node);
  tags.sort((a, b) => a.offset - b.offset);
  let index = 0;
  const stack: string[] = [];
  for (const boundary of [...boundaries].sort((a, b) => a - b)) {
    while (index < tags.length && tags[index].offset < boundary) {
      const tag = tags[index++];
      if (!tag.close) stack.push(tag.name);
      else if (stack[stack.length - 1] === tag.name) stack.pop();
    }
    if (stack.length) return true;
  }
  return false;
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
      (source.content_warnings !== undefined &&
       (!Array.isArray(source.content_warnings) || source.content_warnings.length > 0)))
    throw new ScopedMarkdownError("incomplete_page",
      "Notion did not return complete Markdown; cannot establish reliable section boundaries.",
      "Use get_page_markdown without heading or read blocks directly to investigate missing content.");
  const text = source.markdown;
  if (text.length > 1_000_000)
    throw new ScopedMarkdownError("page_too_large", "Page exceeds the bounded parser input.",
      "Use native block reads for oversized pages.");
  // GFM has no frontmatter grammar. A leading YAML/TOML delimiter can
  // turn metadata into apparent document headings. Do not guess whether a
  // leading thematic break is metadata or content; use the full read instead.
  if (/^\uFEFF?(?:---|\+\+\+)[ \t]*(?:\r\n|\n|\r|$)/.test(text))
    throw new ScopedMarkdownError("unsupported_heading_structure",
      "Leading frontmatter-like delimiter makes visible heading boundaries ambiguous.",
      "Use get_page_markdown without heading or read native blocks.");
  const document = parser.parse(text) as Root;
  const all = headings(document);
  if (all.some((h) => h.offset < 0))
    throw new ScopedMarkdownError("unpositioned_heading", "Markdown heading offsets are unavailable.",
      "Use an unscoped Markdown read or native block reads.");
  const target = headingText.trim().replace(/\s+/g, " ").normalize("NFC");
  const matches = all.filter((h) => h.text.normalize("NFC") === target &&
    (headingLevel === undefined || h.level === headingLevel));
  if (!matches.length)
    throw new ScopedMarkdownError("heading_not_found", "The exact heading was not found.",
      "Check the visible heading spelling or heading_level.");
  if (matches.length > 1)
    throw new ScopedMarkdownError("ambiguous_heading", "Multiple matching headings were found.",
      "Select a unique heading or provide heading_level.");

  const selected = matches[0];
  const next = all.find((h) => h.offset > selected.offset && h.level <= selected.level);
  if (crossesNativeHtmlBoundary(document, [selected.offset, next?.offset ?? text.length]))
    throw new ScopedMarkdownError("unsupported_heading_structure",
      "A native HTML container crosses the selected heading boundary.",
      "Use an unscoped Markdown or native block read for this section.");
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
