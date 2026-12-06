import { z } from "zod";

/** External presentation URL syntax: HTTPS without embedded credentials.
 * This does not verify network reachability or whether a host is public.
 */
export const CREDENTIAL_FREE_HTTPS_URL_SCHEMA = z.url({ protocol: /^https$/ }).refine((value) => {
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}, { message: "URL must not contain credentials." });
