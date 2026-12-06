import { z } from "zod";

/** Writable page covers are external HTTPS images or already uploaded files. */
export const PAGE_COVER_SCHEMA = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("external"),
    external: z.strictObject({
      url: z.url({ protocol: /^https$/ }).refine((value) => {
        try {
          const url = new URL(value);
          return !url.username && !url.password;
        } catch {
          return false;
        }
      }, { message: "Cover URL must not contain credentials." }),
    }),
  }),
  z.strictObject({
    type: z.literal("file_upload"),
    file_upload: z.strictObject({ id: z.uuid() }),
  }),
]);
