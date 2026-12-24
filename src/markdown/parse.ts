import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type {
  Root,
  RootContent,
  Paragraph,
  Heading,
  List,
  ListItem,
  Blockquote,
  Code,
  Image,
  PhrasingContent,
  Link,
  InlineCode,
  Emphasis,
  Strong,
  Delete,
  Text,
  Table,
  Nodes,
} from "mdast";

type RichText =
  | {
      type: "text";
      text: { content: string; link?: { url: string } | null };
      annotations?: Annotations;
    }
  | {
      type: "equation";
      equation: { expression: string };
      annotations?: Annotations;
    };

type Annotations = Partial<{
  bold: boolean;
  italic: boolean;
  strikethrough: boolean;
  underline: boolean;
  code: boolean;
}>;

type NotionBlock = {
  object?: "block";
  type: string;
  [key: string]: unknown;
};

const processor = unified().use(remarkParse).use(remarkGfm);

export function parseMarkdownToBlocks(markdown: string): NotionBlock[] {
  if (!markdown.trim()) return [];
  const tree = processor.parse(markdown) as Root;
  return resolveInline(tree).children.flatMap(convertBlock);
}

// Markdown reads `<token>` as an HTML tag and `[text][1]` as a reference,
// which the converters below don't handle. This turns them into text and links.
function resolveInline(tree: Root): Root {
  const urls = new Map<string, string>();
  const closedTags = new Set<string>();
  const collect = (node: Nodes): void => {
    if (node.type === "definition" && !urls.has(node.identifier)) urls.set(node.identifier, node.url);
    if (node.type === "html") {
      for (const [, name] of node.value.matchAll(/<\/([a-z][a-z\d-]*)/gi)) closedTags.add(name.toLowerCase());
    }
    if ("children" in node) node.children.forEach(collect);
  };
  collect(tree);

  const resolve = (node: Nodes): Nodes => {
    if (node.type === "html" && isPlaceholder(node.value, closedTags)) return { type: "text", value: node.value };
    if (node.type === "imageReference") {
      const url = urls.get(node.identifier);
      if (isWebUrl(url)) return { type: "image", url: url!, alt: node.alt };
    }
    if (node.type === "html" && /^<br\s*\/?>$/i.test(node.value)) return { type: "break" };
    // A link Notion may refuse stays as it is: giving it text could start sending it.
    if (!("children" in node) || (node.type === "link" && !isWebUrl(node.url))) return node;
    const children = node.children.map(resolve);
    dropNewlinesAtBreaks(children);
    const url = node.type === "linkReference" ? urls.get(node.identifier) : undefined;
    return (isWebUrl(url) ? { type: "link", url, children } : { ...node, children }) as Nodes;
  };
  return resolve(tree) as Root;
}

// A source newline next to a `<br>` is the same line break, not a second one.
function dropNewlinesAtBreaks(nodes: Nodes[]): void {
  nodes.forEach((node, i) => {
    if (node.type !== "break") return;
    const before = nodes[i - 1];
    const after = nodes[i + 1];
    if (before?.type === "text") before.value = before.value.replace(/\r?\n$/, "");
    if (after?.type === "text") after.value = after.value.replace(/^\r?\n/, "");
  });
}

/** An opening tag with no attribute value that nothing in the document closes. */
function isPlaceholder(html: string, closedTags: Set<string>): boolean {
  const name = /^<([a-z][a-z\d-]*)(?=[\s>])[^=]*(?<!\/)>$/i.exec(html)?.[1].toLowerCase();
  return name !== undefined && !["br", "hr", "wbr"].includes(name) && !closedTags.has(name);
}

// Notion refuses the whole request over one invalid or overlong url.
function isWebUrl(url: string | undefined): boolean {
  return url !== undefined && url.length <= 2000 && /^https?:\/\/\S+$/i.test(url) && URL.canParse(url);
}

function convertBlock(node: RootContent): NotionBlock[] {
  switch (node.type) {
    case "paragraph":
      return paragraphFrom(node);
    case "heading":
      return [headingFrom(node)];
    case "list":
      return convertList(node);
    case "blockquote":
      return convertBlockquote(node);
    case "code":
      return [codeFrom(node)];
    case "thematicBreak":
      return [{ type: "divider", divider: {} }];
    case "table":
      return [tableFrom(node)];
    default:
      return [];
  }
}

// A GFM table becomes a Notion table block whose children are table_row
// blocks. Notion insists that every row has exactly table_width cells and
// that the rows travel with the table, so short rows are padded and the
// header row is kept as the first row with has_column_header.
function tableFrom(node: Table): NotionBlock {
  const rows = node.children.map((row) => row.children.map((cell) => phrasingToRichText(cell.children)));
  const width = Math.max(1, ...rows.map((r) => r.length));
  const children = rows.map((cells) => {
    const padded = [...cells];
    while (padded.length < width) padded.push([]);
    return { type: "table_row", table_row: { cells: padded } };
  });
  return {
    type: "table",
    table: {
      table_width: width,
      has_column_header: true,
      has_row_header: false,
      children,
    },
  };
}

function paragraphFrom(node: Paragraph): NotionBlock[] {
  if (node.children.length === 1 && node.children[0].type === "image") {
    return [imageFrom(node.children[0])];
  }
  const pieces = node.children.flatMap((child) => cutAtImages(child));
  if (!pieces.some(isImageBlock)) return [textParagraph(phrasingToRichText(node.children))];
  return wrapRuns(pieces, (run) => {
    const richText = trimRichText(phrasingToRichText(run));
    return richText.length ? [textParagraph(richText)] : [];
  });
}

function textParagraph(richText: RichText[]): NotionBlock {
  return { type: "paragraph", paragraph: { rich_text: richText } };
}

type Piece = PhrasingContent | NotionBlock;

function isImageBlock(piece: Piece): piece is NotionBlock {
  return "image" in piece;
}

// Notion has no inline images, so an image cuts the text around it and gets a
// block of its own. Formatting and links carry over to the text on both sides.
function cutAtImages(node: PhrasingContent, href?: string): Piece[] {
  if (node.type === "image") return isWebUrl(node.url) ? [imageFrom(node, href)] : [node];
  if (!("children" in node)) return [node];
  const link = node.type === "link" && isWebUrl(node.url) ? node.url : href;
  const pieces = node.children.flatMap((child) => cutAtImages(child, link));
  if (!pieces.some(isImageBlock)) return [node];
  return wrapRuns(pieces, (children) => [{ ...node, children } as PhrasingContent]);
}

/** Replaces each run of text between image blocks with `wrap(run)`. */
function wrapRuns<T>(pieces: Piece[], wrap: (run: PhrasingContent[]) => T[]): Array<T | NotionBlock> {
  const out: Array<T | NotionBlock> = [];
  let run: PhrasingContent[] = [];
  for (const piece of pieces) {
    if (!isImageBlock(piece)) {
      run.push(piece);
      continue;
    }
    if (run.length) out.push(...wrap(run));
    out.push(piece);
    run = [];
  }
  if (run.length) out.push(...wrap(run));
  return out;
}

// The space or newline that separated text from an image would show up as a
// stray blank at the edge of the new paragraph.
function trimRichText(items: RichText[]): RichText[] {
  const first = items[0];
  if (first?.type === "text") first.text.content = first.text.content.trimStart();
  const last = items[items.length - 1];
  if (last?.type === "text") last.text.content = last.text.content.trimEnd();
  return items.filter((item) => item.type !== "text" || item.text.content);
}

function headingFrom(node: Heading): NotionBlock {
  const level = Math.min(4, node.depth) as 1 | 2 | 3 | 4;
  const key = `heading_${level}` as const;
  return {
    type: key,
    [key]: { rich_text: phrasingToRichText(node.children) },
  };
}

function convertList(node: List): NotionBlock[] {
  const isOrdered = node.ordered === true;
  const type = isOrdered ? "numbered_list_item" : "bulleted_list_item";
  return node.children.map((item) => listItemBlock(item, type));
}

function listItemBlock(
  item: ListItem,
  defaultType: "numbered_list_item" | "bulleted_list_item"
): NotionBlock {
  const isToDo = typeof item.checked === "boolean";
  const firstParaIdx = item.children.findIndex((c) => c.type === "paragraph");
  const head =
    firstParaIdx >= 0
      ? (item.children[firstParaIdx] as Paragraph)
      : ({ type: "paragraph", children: [] } as Paragraph);
  // Images in the item's text become its first children.
  const blocks = paragraphFrom(head);
  const lead = blocks[0]?.type === "paragraph" ? blocks.shift() : undefined;
  const richText = lead ? (lead.paragraph as { rich_text: RichText[] }).rich_text : [];
  const tail = item.children.filter((_, i) => i !== firstParaIdx);
  const children = [...blocks, ...tail.flatMap(convertBlock)];

  if (isToDo) {
    return {
      type: "to_do",
      to_do: {
        rich_text: richText,
        checked: item.checked === true,
        ...(children.length ? { children } : {}),
      },
    };
  }

  return {
    type: defaultType,
    [defaultType]: {
      rich_text: richText,
      ...(children.length ? { children } : {}),
    },
  };
}

function convertBlockquote(node: Blockquote): NotionBlock[] {
  const children = node.children.flatMap(convertBlock);
  if (children.length === 0) return [];
  const [first, ...rest] = children;
  if (first.type === "paragraph") {
    const paragraph = first.paragraph as { rich_text: RichText[] };
    return [
      {
        type: "quote",
        quote: {
          rich_text: paragraph.rich_text,
          ...(rest.length ? { children: rest } : {}),
        },
      },
    ];
  }
  return [
    {
      type: "quote",
      quote: { rich_text: [], children },
    },
  ];
}

function codeFrom(node: Code): NotionBlock {
  return {
    type: "code",
    code: {
      rich_text: splitLongText([
        {
          type: "text" as const,
          text: { content: node.value },
        },
      ]),
      language: normalizeLanguage(node.lang),
    },
  };
}

// An image block can't be clickable, so a linked image carries the link in its caption.
function imageFrom(node: Image, href?: string): NotionBlock {
  const caption = node.alt || href;
  return {
    type: "image",
    image: {
      type: "external",
      external: { url: node.url },
      ...(caption
        ? {
            caption: splitLongText([
              { type: "text" as const, text: { content: caption, ...(href ? { link: { url: href } } : {}) } },
            ]),
          }
        : {}),
    },
  };
}

function phrasingToRichText(
  nodes: PhrasingContent[],
  annotations: Annotations = {}
): RichText[] {
  const out: RichText[] = [];
  for (const node of nodes) {
    pushPhrasing(node, annotations, out);
  }
  return splitLongText(mergeAdjacent(out));
}

// Notion refuses a request whose rich text holds more than 2000 characters in
// one text object, so a long paragraph or code block is sent as consecutive
// objects that share its annotations and link. A cut never lands between the
// two halves of a surrogate pair.
const MAX_TEXT_LENGTH = 2000;

function splitLongText<T extends RichText>(items: T[]): T[] {
  return items.flatMap((item) => {
    if (item.type !== "text" || item.text.content.length <= MAX_TEXT_LENGTH) return [item];
    const pieces: T[] = [];
    const content = item.text.content;
    for (let start = 0; start < content.length; ) {
      let end = Math.min(start + MAX_TEXT_LENGTH, content.length);
      const last = content.charCodeAt(end - 1);
      if (end < content.length && last >= 0xd800 && last <= 0xdbff) end--;
      pieces.push({ ...item, text: { ...item.text, content: content.slice(start, end) } });
      start = end;
    }
    return pieces;
  });
}

function pushPhrasing(
  node: PhrasingContent,
  annotations: Annotations,
  out: RichText[]
): void {
  switch (node.type) {
    case "text":
      out.push(textRT((node as Text).value, annotations));
      return;
    case "strong":
      for (const c of (node as Strong).children) {
        pushPhrasing(c, { ...annotations, bold: true }, out);
      }
      return;
    case "emphasis":
      for (const c of (node as Emphasis).children) {
        pushPhrasing(c, { ...annotations, italic: true }, out);
      }
      return;
    case "delete":
      for (const c of (node as Delete).children) {
        pushPhrasing(c, { ...annotations, strikethrough: true }, out);
      }
      return;
    case "inlineCode":
      out.push(textRT((node as InlineCode).value, { ...annotations, code: true }));
      return;
    case "link": {
      const link = node as Link;
      const inner: RichText[] = [];
      for (const c of link.children) pushPhrasing(c, annotations, inner);
      const merged = mergeAdjacent(inner);
      // Text standing in for an image must not bring along a link Notion would refuse.
      const keepUrl = isWebUrl(link.url) || !hasImage(link);
      for (const r of merged) {
        if (r.type === "text" && keepUrl) r.text.link = { url: link.url };
        out.push(r);
      }
      return;
    }
    case "linkReference":
      // Not resolved to a web url, so only its text is kept.
      for (const c of node.children) pushPhrasing(c, annotations, out);
      return;
    case "break":
      out.push(textRT("\n", annotations));
      return;
    case "image": {
      // Where there is no room for an image block, keep the image as a link.
      const label = node.alt || (/^data:/i.test(node.url) ? "image" : node.url);
      if (!label) return;
      const text = textRT(label, annotations);
      if (text.type === "text" && isWebUrl(node.url)) text.text.link = { url: node.url };
      out.push(text);
      return;
    }
    case "imageReference":
      // Not resolved to a web url, so only its name is kept.
      out.push(textRT(node.alt || node.identifier, annotations));
      return;
    default:
      // Unhandled inline (html tag, footnote, etc.)
      return;
  }
}

function hasImage(node: Nodes): boolean {
  if (node.type === "image" || node.type === "imageReference") return true;
  return "children" in node && node.children.some(hasImage);
}

function textRT(content: string, annotations: Annotations): RichText {
  const cleaned = clean(annotations);
  return {
    type: "text",
    text: { content },
    ...(Object.keys(cleaned).length ? { annotations: cleaned } : {}),
  };
}

function clean(a: Annotations): Annotations {
  const out: Annotations = {};
  if (a.bold) out.bold = true;
  if (a.italic) out.italic = true;
  if (a.strikethrough) out.strikethrough = true;
  if (a.underline) out.underline = true;
  if (a.code) out.code = true;
  return out;
}

function mergeAdjacent(items: RichText[]): RichText[] {
  const out: RichText[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.type === "text" &&
      item.type === "text" &&
      sameAnnotations(prev.annotations, item.annotations) &&
      sameLink(prev.text.link, item.text.link)
    ) {
      prev.text.content += item.text.content;
      continue;
    }
    out.push(item);
  }
  return out;
}

function sameAnnotations(a?: Annotations, b?: Annotations): boolean {
  return JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
}

function sameLink(a?: { url: string } | null, b?: { url: string } | null): boolean {
  return (a?.url ?? null) === (b?.url ?? null);
}

const KNOWN_LANGUAGES = new Set([
  "abap", "arduino", "bash", "basic", "c", "clojure", "coffeescript", "c++",
  "c#", "css", "dart", "diff", "docker", "elixir", "elm", "erlang", "flow",
  "fortran", "f#", "gherkin", "glsl", "go", "graphql", "groovy", "haskell",
  "html", "java", "javascript", "json", "julia", "kotlin", "latex", "less",
  "lisp", "livescript", "lua", "makefile", "markdown", "markup", "matlab",
  "mermaid", "nix", "objective-c", "ocaml", "pascal", "perl", "php", "plain text",
  "powershell", "prolog", "protobuf", "python", "r", "reason", "ruby", "rust",
  "sass", "scala", "scheme", "scss", "shell", "sql", "swift", "typescript",
  "vb.net", "verilog", "vhdl", "visual basic", "webassembly", "xml", "yaml",
]);

function normalizeLanguage(lang: string | null | undefined): string {
  if (!lang) return "plain text";
  const lower = lang.toLowerCase();
  if (KNOWN_LANGUAGES.has(lower)) return lower;
  const aliases: Record<string, string> = {
    js: "javascript",
    ts: "typescript",
    py: "python",
    rb: "ruby",
    sh: "shell",
    yml: "yaml",
    md: "markdown",
    "c++": "c++",
    cpp: "c++",
    cs: "c#",
    "objc": "objective-c",
    rs: "rust",
    tsx: "typescript",
    jsx: "javascript",
  };
  return aliases[lower] ?? "plain text";
}
