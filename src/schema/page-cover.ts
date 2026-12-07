import { z } from "zod";
import { CREDENTIAL_FREE_HTTPS_URL_SCHEMA } from "./public-https-url.js";

/** Writable page covers are external HTTPS images or already uploaded files. */
export const PAGE_COVER_SCHEMA = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("external"),
    external: z.strictObject({
      url: CREDENTIAL_FREE_HTTPS_URL_SCHEMA.describe("HTTPS URL without embedded credentials for the cover image. Supply a publicly accessible resource. Public reachability is not verified by this server."),
    }),
  }),
  z.strictObject({
    type: z.literal("file_upload"),
    file_upload: z.strictObject({ id: z.uuid() }),
  }),
]);
