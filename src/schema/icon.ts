import { EmojiRequest } from "../types/emoji.js";
import { z } from "zod";
import { notionId } from "./id.js";

export const NOTION_ICON_COLORS = [
  "gray",
  "lightgray",
  "brown",
  "yellow",
  "orange",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export const EMOJI_ICON_SCHEMA = z.object({
  type: z.literal("emoji"),
  emoji: z
    .string()
    .refine((value) => /(\p{Emoji}\uFE0F|\p{Emoji_Presentation})/gu.test(value), {
      error: "Invalid emoji",
    })
    .transform((value) => value as EmojiRequest),
});

export const CUSTOM_EMOJI_ICON_SCHEMA = z.object({
  type: z.literal("custom_emoji"),
  custom_emoji: z.object({
    id: notionId().describe("Custom emoji UUID."),
    name: z.string().optional(),
    url: z.url({ protocol: /^https?$/ }).optional(),
  }),
});

export const NOTION_ICON_OBJECT_SCHEMA = z.object({
  type: z.literal("icon"),
  icon: z.object({
    name: z.string().min(1).describe("Native Notion icon name (e.g. 'home', 'chart', 'star')."),
    color: z.enum(NOTION_ICON_COLORS).optional().describe("Native Notion icon color."),
  }),
});

export const EXTERNAL_ICON_SCHEMA = z.object({
  type: z.literal("external"),
  external: z.object({
    url: z.url({ protocol: /^https?$/ }).describe("Public http/https URL of the icon image."),
  }),
});

export const FILE_UPLOAD_ICON_SCHEMA = z.object({
  type: z.literal("file_upload"),
  file_upload: z.object({
    id: notionId().describe("Uploaded file_upload ID."),
  }),
});

export const ICON_SCHEMA = z
  .discriminatedUnion("type", [
    EMOJI_ICON_SCHEMA,
    CUSTOM_EMOJI_ICON_SCHEMA,
    NOTION_ICON_OBJECT_SCHEMA,
    EXTERNAL_ICON_SCHEMA,
    FILE_UPLOAD_ICON_SCHEMA,
  ])
  .describe("Notion icon object: emoji, custom_emoji, native icon, external URL, or file_upload.");

export const CALLOUT_ICON_SCHEMA = z
  .discriminatedUnion("type", [
    EMOJI_ICON_SCHEMA,
    CUSTOM_EMOJI_ICON_SCHEMA,
    NOTION_ICON_OBJECT_SCHEMA,
    EXTERNAL_ICON_SCHEMA,
  ])
  .describe("Callout icon object: emoji, custom_emoji, native icon, or external URL (file_upload excluded).");
