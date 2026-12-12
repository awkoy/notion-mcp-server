import { z } from "zod";
import { COLOR_SCHEMA } from "./color.js";
import { ICON_SCHEMA } from "./icon.js";
import { RICH_TEXT_ITEM_REQUEST_SCHEMA } from "./rich-text.js";
import { preprocessJson } from "./preprocess.js";
import { LANGUAGE_SCHEMA } from "./lang.js";
import { notionId } from "./id.js";
import { EXTERNAL_FILE_SCHEMA, FILE_UPLOAD_SCHEMA } from "./file.js";

// Only `type` is a request field. `object`, `created_time`, `has_children`,
// `archived` … are what Notion echoes back, and listing them in every block
// variant doubled the emitted schema for nothing a caller could set.
export const BASE_BLOCK_REQUEST_SCHEMA = z.object({
  type: z.string().describe("Type of block"),
});

export const TEXT_BLOCK_BASE_REQUEST_SCHEMA = z.object({
  rich_text: z
    .array(RICH_TEXT_ITEM_REQUEST_SCHEMA)
    .describe("Array of rich text content"),
  color: COLOR_SCHEMA.optional().describe("Color of the block"),
});

export const PARAGRAPH_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("paragraph").describe("Paragraph block type"),
  paragraph: TEXT_BLOCK_BASE_REQUEST_SCHEMA.describe("Paragraph block content"),
});

export const HEADING1_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("heading_1").describe("Heading 1 block type"),
  heading_1: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    is_toggleable: z
      .boolean()
      .optional()
      .describe("Whether heading can be toggled"),
  }).describe("Heading 1 block content"),
});

export const HEADING2_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("heading_2").describe("Heading 2 block type"),
  heading_2: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    is_toggleable: z
      .boolean()
      .optional()
      .describe("Whether heading can be toggled"),
  }).describe("Heading 2 block content"),
});

export const HEADING3_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("heading_3").describe("Heading 3 block type"),
  heading_3: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    is_toggleable: z
      .boolean()
      .optional()
      .describe("Whether heading can be toggled"),
  }).describe("Heading 3 block content"),
});

export const HEADING4_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("heading_4").describe("Heading 4 block type"),
  heading_4: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    is_toggleable: z
      .boolean()
      .optional()
      .describe("Whether heading can be toggled"),
  }).describe("Heading 4 block content"),
});

export const TAB_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("tab").describe("Tab block type"),
  tab: z
    .object({
      icon: ICON_SCHEMA.optional(),
    })
    .describe("Tab block content"),
});

export const QUOTE_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("quote").describe("Quote block type"),
  quote: TEXT_BLOCK_BASE_REQUEST_SCHEMA.describe("Quote block content"),
});

export const CALLOUT_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("callout").describe("Callout block type"),
  callout: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    icon: ICON_SCHEMA.optional().describe("Icon for the callout"),
  }).describe("Callout block content"),
});

export const TOGGLE_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("toggle").describe("Toggle block type"),
  toggle: TEXT_BLOCK_BASE_REQUEST_SCHEMA.describe("Toggle block content"),
});

export const BULLETED_LIST_ITEM_BLOCK_REQUEST_SCHEMA =
  BASE_BLOCK_REQUEST_SCHEMA.extend({
    type: z
      .literal("bulleted_list_item")
      .describe("Bulleted list item block type"),
    bulleted_list_item: TEXT_BLOCK_BASE_REQUEST_SCHEMA.describe(
      "Bulleted list item block content"
    ),
  });

export const NUMBERED_LIST_ITEM_BLOCK_REQUEST_SCHEMA =
  BASE_BLOCK_REQUEST_SCHEMA.extend({
    type: z
      .literal("numbered_list_item")
      .describe("Numbered list item block type"),
    numbered_list_item: TEXT_BLOCK_BASE_REQUEST_SCHEMA.describe(
      "Numbered list item block content"
    ),
  });

export const TO_DO_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("to_do").describe("To-do block type"),
  to_do: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    checked: z.boolean().optional().describe("Whether the to-do is checked"),
  }).describe("To-do block content"),
});

export const CODE_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("code").describe("Code block type"),
  code: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    language: LANGUAGE_SCHEMA,
  }).describe("Code block content"),
});

export const DIVIDER_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("divider").describe("Divider block type"),
  divider: z.object({}).describe("Divider block content"),
});

const IMAGE_CAPTION = {
  caption: z
    .array(RICH_TEXT_ITEM_REQUEST_SCHEMA)
    .optional()
    .describe("Image caption"),
};

/** Operator opt-in for uploaded-file embeds; MIME is not a safety review. */
export function uploadedEmbedEnabled(): boolean {
  return process.env.NOTION_ALLOW_HTML_EMBEDS?.trim().toLowerCase() === "true";
}

// Same mutually exclusive URL / uploaded-file contract as PR #162.
export const EMBED_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("embed").describe("Embed block type (external URL or uploaded HTML file_upload)"),
  embed: z.union([
    z.object({
      url: z.url({ protocol: /^https?$/ }).describe("External http/https embed URL."),
      caption: z.array(RICH_TEXT_ITEM_REQUEST_SCHEMA).optional(),
    }).strict(),
    z.object({
      type: z.literal("file_upload").optional(),
      file_upload: z.object({ id: notionId().describe("Uploaded file_upload ID.") }),
      caption: z.array(RICH_TEXT_ITEM_REQUEST_SCHEMA).optional(),
    }).strict(),
  ]),
});

export function hasUploadedEmbed(body: unknown): boolean {
  return !!body && typeof body === "object" &&
    ("file_upload" in body || ("type" in body && body.type === "file_upload"));
}

/** Validate and gate file-backed embeds even under legacy structured block wrappers. */
function validateEmbedTree(block: unknown, ctx: z.RefinementCtx): void {
  const stack: unknown[] = [block];
  const seen = new WeakSet<object>();
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    const b = node as Record<string, unknown>;
    if (b.type === "embed" || Object.hasOwn(b, "embed")) {
      if (hasUploadedEmbed(b.embed) && !uploadedEmbedEnabled()) {
        ctx.addIssue({ code: "custom", message: "Uploaded embeds require operator NOTION_ALLOW_HTML_EMBEDS=true." });
      }
      const parsed = EMBED_BLOCK_REQUEST_SCHEMA.safeParse({ ...b, type: b.type ?? "embed" });
      if (!parsed.success) ctx.addIssue({ code: "custom", message: "Invalid embed: " + parsed.error.message });
    }
    // Notion permits an omitted type on nested request objects. Scan every
    // body containing children, not just the explicitly typed body.
    for (const body of Object.values(b)) {
      if (body && typeof body === "object" && "children" in body && Array.isArray(body.children))
        for (const child of body.children) stack.push(child);
    }
    if (Array.isArray(b.children)) for (const child of b.children) stack.push(child);
  }
}
export const IMAGE_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("image").describe("Image block type"),
  image: z
    .discriminatedUnion("type", [
      EXTERNAL_FILE_SCHEMA.extend(IMAGE_CAPTION),
      FILE_UPLOAD_SCHEMA.extend(IMAGE_CAPTION),
    ])
    .describe("Image block content"),
});

export const TEXT_BLOCK_REQUEST_SCHEMA = z.preprocess(
  preprocessJson,
  z
    .discriminatedUnion("type", [
      PARAGRAPH_BLOCK_REQUEST_SCHEMA,
      HEADING1_BLOCK_REQUEST_SCHEMA,
      HEADING2_BLOCK_REQUEST_SCHEMA,
      HEADING3_BLOCK_REQUEST_SCHEMA,
      HEADING4_BLOCK_REQUEST_SCHEMA,
      QUOTE_BLOCK_REQUEST_SCHEMA,
      CALLOUT_BLOCK_REQUEST_SCHEMA,
      TOGGLE_BLOCK_REQUEST_SCHEMA,
      BULLETED_LIST_ITEM_BLOCK_REQUEST_SCHEMA,
      NUMBERED_LIST_ITEM_BLOCK_REQUEST_SCHEMA,
      TO_DO_BLOCK_REQUEST_SCHEMA,
      CODE_BLOCK_REQUEST_SCHEMA,
      DIVIDER_BLOCK_REQUEST_SCHEMA,
      IMAGE_BLOCK_REQUEST_SCHEMA,
      TAB_BLOCK_REQUEST_SCHEMA,
    ])
    .describe("Union of all possible text block request types")
);


// A structural check, not a whitelist. Notion has more than thirty block types
// and adds more, so an enum here would reject a valid block the day Notion
// ships one. Requiring `type` plus a body keyed by it catches what callers
// actually get wrong: a misspelled type, and a block with no body.
export const BLOCK_INPUT_SCHEMA = z
  .looseObject({
    type: z.string().describe('Block type, e.g. "paragraph", "image", "table".'),
  })
  .refine((b) => Object.hasOwn(b, b.type), {
    error: (issue) => {
      const type = (issue.input as { type?: string })?.type;
      return `Block has no "${type}" body. A block is { "type": "${type}", "${type}": { ... } }.`;
    },
  })
  .superRefine(validateEmbedTree)
  .describe(
    'A Notion block: { "type": "<name>", "<name>": { ... } }. Prefer `markdown` for prose.'
  );
