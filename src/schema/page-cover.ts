import { z } from "zod";
import { PUBLIC_HTTPS_URL_SCHEMA } from "./public-https-url.js";

/** Writable page covers are external HTTPS images or already uploaded files. */
export const PAGE_COVER_SCHEMA = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("external"),
    external: z.strictObject({
      url: PUBLIC_HTTPS_URL_SCHEMA.describe("Public HTTPS URL of the cover image, without credentials."),
    }),
  }),
  z.strictObject({
    type: z.literal("file_upload"),
    file_upload: z.strictObject({ id: z.uuid() }),
  }),
]);
