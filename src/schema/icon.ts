import { EmojiRequest } from "../types/emoji.js";
import { z } from "zod";
import { notionId } from "./id.js";
import { CREDENTIAL_FREE_HTTPS_URL_SCHEMA } from "./public-https-url.js";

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

export const EMOJI_ICON_SCHEMA = z.strictObject({
  type: z.literal("emoji"),
  emoji: z
    .string()
    .refine((value) => /(\p{Emoji}\uFE0F|\p{Emoji_Presentation})/gu.test(value), {
      error: "Invalid emoji",
    })
    .transform((value) => value as EmojiRequest),
});

export const CUSTOM_EMOJI_ICON_SCHEMA = z.strictObject({
  type: z.literal("custom_emoji"),
  custom_emoji: z.strictObject({
    id: notionId().describe("Custom emoji UUID."),
    // Read responses may contain these fields; never forward them in a write.
    name: z.string().optional(),
    url: z.url({ protocol: /^https$/ }).optional(),
  }).transform(({ id }) => ({ id })),
});

export const NOTION_ICON_OBJECT_SCHEMA = z.strictObject({
  type: z.literal("icon"),
  icon: z.strictObject({
    name: z.string().min(1).describe("Native Notion icon name (e.g. 'home', 'chart', 'star')."),
    color: z.enum(NOTION_ICON_COLORS).optional().describe("Native Notion icon color."),
  }),
});

export const EXTERNAL_ICON_SCHEMA = z.strictObject({
  type: z.literal("external"),
  external: z.strictObject({
    url: CREDENTIAL_FREE_HTTPS_URL_SCHEMA.describe("HTTPS URL without embedded credentials for the icon image. Supply a publicly accessible resource. Public reachability is not verified by this server."),
  }),
});

export const FILE_UPLOAD_ICON_SCHEMA = z.strictObject({
  type: z.literal("file_upload"),
  file_upload: z.strictObject({
    id: z.uuid().describe("Uploaded file_upload ID."),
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
