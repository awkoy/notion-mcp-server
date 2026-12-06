import { z } from "zod";
import { COLOR_SCHEMA } from "./color.js";
import { ICON_SCHEMA } from "./icon.js";
import { RICH_TEXT_ITEM_REQUEST_SCHEMA } from "./rich-text.js";
import { preprocessJson } from "./preprocess.js";
import { LANGUAGE_SCHEMA } from "./lang.js";
import { EXTERNAL_FILE_SCHEMA, FILE_UPLOAD_SCHEMA, FILE_UPLOAD_ID_SCHEMA } from "./file.js";
import { notionId } from "./id.js";

// Only `type` is a request field. `object`, `created_time`, `has_children`,
// `archived` … are what Notion echoes back, and listing them in every block
// variant doubled the emitted schema for nothing a caller could set.
export const BASE_BLOCK_REQUEST_SCHEMA = z.object({
  type: z.string().describe("Type of block"),
});

// Preserve forward-compatible block types, but never accept arbitrary JSON
// values as nested children. The canonical structural schema is below.
const NESTED_BLOCK_REQUEST_SCHEMA = z.lazy(() => BLOCK_INPUT_SCHEMA);

export const TEXT_BLOCK_BASE_REQUEST_SCHEMA = z.object({
  rich_text: z
    .array(RICH_TEXT_ITEM_REQUEST_SCHEMA)
    .describe("Array of rich text content"),
  color: COLOR_SCHEMA.optional().describe("Color of the block"),
});

export const PARAGRAPH_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("paragraph").describe("Paragraph block type"),
  paragraph: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    icon: ICON_SCHEMA.optional().describe("Optional tab label icon (used for paragraph items inside a tab block)."),
    children: z.array(NESTED_BLOCK_REQUEST_SCHEMA).max(100).optional(),
  }).describe("Paragraph block content"),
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

export const TAB_ITEM_BLOCK_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("paragraph").describe("Each tab panel is a paragraph block (with optional icon and nested children)."),
  paragraph: TEXT_BLOCK_BASE_REQUEST_SCHEMA.extend({
    icon: ICON_SCHEMA.optional().describe("Icon rendered on the tab label."),
    children: z.array(NESTED_BLOCK_REQUEST_SCHEMA).max(100).optional().describe("Nested blocks inside this tab panel."),
  }),
});

export const TAB_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("tab").describe("Native tab container block"),
  tab: z
    .object({
      children: z
        .array(TAB_ITEM_BLOCK_SCHEMA)
        .min(1)
        .max(100)
        .describe("One or more paragraph blocks representing each tab and its panel children."),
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
    // The current upstream ICON_SCHEMA supports emoji only; accept native
    // file_upload for callouts too. A subsequent icon-schema PR expands this.
    icon: z.union([
      ICON_SCHEMA,
      z.strictObject({ type: z.literal("file_upload"), file_upload: z.strictObject({ id: FILE_UPLOAD_ID_SCHEMA }) }),
    ]).optional().describe("Callout icon: emoji or file_upload (additional icon types follow the shared icon schema)."),
    children: z.array(NESTED_BLOCK_REQUEST_SCHEMA).max(100).optional(),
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

export const EMBED_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("embed").describe("Embed block type (external URL or uploaded HTML file_upload)"),
  embed: z.union([
    z.object({
      url: z.url({ protocol: /^https?$/ }).describe("External http/https embed URL."),
      caption: z.array(RICH_TEXT_ITEM_REQUEST_SCHEMA).optional(),
    }).strict(),
    z.object({
      type: z.literal("file_upload"),
      file_upload: z.strictObject({ id: FILE_UPLOAD_ID_SCHEMA }),
      caption: z.array(RICH_TEXT_ITEM_REQUEST_SCHEMA).optional(),
    }).strict(),
  ]),
});

export const EQUATION_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("equation").describe("Equation block type"),
  equation: z.object({
    expression: z.string().min(1).describe("KaTeX math expression."),
  }),
});

export const COLUMN_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("column").describe("Column block inside a column_list container"),
  column: z.object({
    width_ratio: z.number().gt(0).lt(1).optional().describe("Column width ratio (0 < width_ratio < 1)."),
    children: z.array(NESTED_BLOCK_REQUEST_SCHEMA).min(1).max(100).describe("At least one block per column, per Notion API."),
  }),
});

export const COLUMN_LIST_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("column_list").describe("Column list layout container (at least 2 columns)"),
  column_list: z
    .object({
      children: z.array(COLUMN_BLOCK_REQUEST_SCHEMA).min(2).max(100),
    })
    .superRefine((cl, ctx) => {
      const ratios = cl.children
        .map((c) => c.column.width_ratio)
        .filter((r): r is number => typeof r === "number");
      if (ratios.length > 0 && (ratios.length !== cl.children.length ||
          Math.abs(ratios.reduce((a, b) => a + b, 0) - 1) > 0.0001)) {
        ctx.addIssue({
          code: "custom",
          path: ["children"],
          message: "Provide width_ratio for all columns (sum must equal 1) or omit all ratios for equal widths.",
        });
      }
    }),
});

export const SYNCED_BLOCK_REQUEST_SCHEMA = BASE_BLOCK_REQUEST_SCHEMA.extend({
  type: z.literal("synced_block").describe("Synced block container"),
  synced_block: z
    .object({
      synced_from: z
        .object({
          type: z.literal("block_id").optional(),
          block_id: notionId("block"),
        })
        .nullable(),
      children: z.array(NESTED_BLOCK_REQUEST_SCHEMA).max(100).optional(),
    })
    .superRefine((sb, ctx) => {
      if (sb.synced_from !== null && sb.children !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["children"],
          message: "Reference synced blocks (synced_from !== null) cannot specify children.",
        });
      }
    }),
});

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
      EMBED_BLOCK_REQUEST_SCHEMA,
      EQUATION_BLOCK_REQUEST_SCHEMA,
      COLUMN_LIST_BLOCK_REQUEST_SCHEMA,
      SYNCED_BLOCK_REQUEST_SCHEMA,
    ])
    .describe("Union of all possible text and layout block request types")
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
  .superRefine((block, ctx) => {
    // Keep forward-compatible structural validation for the full Notion block
    // surface (tables, bookmarks, videos and future types). Validate only
    // modern native shapes whose typed schemas this PR actually introduces.
    const typed: Record<string, { safeParse: (v: unknown) => z.ZodSafeParseResult<unknown> }> = {
      paragraph: PARAGRAPH_BLOCK_REQUEST_SCHEMA,
      callout: CALLOUT_BLOCK_REQUEST_SCHEMA,
      tab: TAB_BLOCK_REQUEST_SCHEMA,
      column_list: COLUMN_LIST_BLOCK_REQUEST_SCHEMA,
      column: COLUMN_BLOCK_REQUEST_SCHEMA,
      synced_block: SYNCED_BLOCK_REQUEST_SCHEMA,
      embed: EMBED_BLOCK_REQUEST_SCHEMA,
      equation: EQUATION_BLOCK_REQUEST_SCHEMA,
    };
    const schemaFor = (type: unknown) =>
      typeof type === "string" && Object.hasOwn(typed, type) ? typed[type] : undefined;
    const schema = schemaFor(block.type);
    // Inspect legacy wrappers too: their descendants must not bypass the
    // native schemas. Preserve overflow on legacy-only ancestors, which the
    // writer chunks, and bound any native/paragraph/callout subtree.
    const stack: Array<{
      value: unknown; depth: number; nativeDepth?: number; covered?: boolean; leave?: boolean;
    }> = [{ value: block, depth: 0 }];
    const ancestors = new WeakSet<object>();
    const nestedNative: unknown[] = [];
    while (stack.length) {
      const { value, depth, nativeDepth, covered, leave } = stack.pop()!;
      if (!value || typeof value !== "object") continue;
      if (leave) { ancestors.delete(value); continue; }
      if (ancestors.has(value)) {
        ctx.addIssue({ code: "custom", message: "Cyclic native block children are unsupported." });
        return;
      }
      ancestors.add(value);
      stack.push({ value, depth, leave: true });
      const type = (value as { type?: unknown }).type;
      const nodeSchema = schemaFor(type);
      const boundedDepth = nativeDepth ??
        (nodeSchema || type === "paragraph" || type === "callout" ? 0 : undefined);
      if (boundedDepth !== undefined && boundedDepth > 12) {
        ctx.addIssue({ code: "custom", message: "Native block nesting exceeds the 12-level validation bound." });
        return;
      }
      // Validate only the outermost typed descendants here; their own
      // recursive schemas validate the rest after this cycle/depth pass.
      if (!covered && nodeSchema && depth > 0) nestedNative.push(value);
      const body = typeof type === "string"
        ? (value as Record<string, unknown>)[type] : undefined;
      if (!body || typeof body !== "object") continue;
      const children = (body as { children?: unknown }).children;
      if (!Array.isArray(children)) continue;
      if (boundedDepth !== undefined && children.length > 100) {
        ctx.addIssue({ code: "custom", message: "Native container children exceed 100 blocks." });
        return;
      }
      for (const child of children) stack.push({
        value: child, depth: depth + 1,
        nativeDepth: boundedDepth === undefined ? undefined : boundedDepth + 1,
        covered: covered || !!nodeSchema,
      });
    }
    for (const nested of nestedNative) {
      const parsed = BLOCK_INPUT_SCHEMA.safeParse(nested);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          ctx.addIssue({ code: "custom", message: "Nested native block: " + issue.message });
        }
      }
    }
    if (!schema) return;
    // The current writer cannot defer a required tab/column-list child when
    // it has grandchildren with deeper children: it would send an empty
    // native container on the first request. Refuse before any API mutation.
    if (block.type === "tab" || block.type === "column_list") {
      const direct = (block[block.type] as { children?: unknown } | null | undefined)?.children;
      if (Array.isArray(direct) && direct.some((child) => {
        const body = child?.[child?.type];
        return Array.isArray(body?.children) && body.children.some((grandchild: unknown) => {
          if (!grandchild || typeof grandchild !== "object") return false;
          const g = grandchild as Record<string, any>;
          return typeof g.type === "string" && Array.isArray(g[g.type]?.children) &&
            g[g.type].children.length > 0;
        });
      })) {
        ctx.addIssue({
          code: "custom",
          message: "Nested native tab/column-list requires more levels than one write can initialize; split into shallower operations.",
        });
        return;
      }
    }
    const parsed = schema.safeParse(block);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: "custom", path: issue.path,
          message: issue.message });
      }
    }
  })
  .describe(
    'A Notion block: { "type": "<name>", "<name>": { ... } }. The emitted schema is a forward-compatible structural fallback; known native shapes, body presence, recursion bounds and cross-field constraints are checked at runtime. Prefer `markdown` for prose.'
  );
