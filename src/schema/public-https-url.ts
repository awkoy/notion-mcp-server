import { isIP } from "node:net";
import { z } from "zod";

/** Reject obvious local destinations without making a network request.
 * A domain can still resolve privately or redirect: public reachability and
 * downstream Notion fetch behavior are NOT verified by this syntax check.
 */
export const CREDENTIAL_FREE_HTTPS_URL_SCHEMA = z.url({ protocol: /^https$/ }).refine((value) => {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const internalName = host === "localhost" ||
      /\.(?:localhost|local|internal|lan|invalid)$/.test(host);
    // Block IP literals, including WHATWG-normalized hexadecimal IPv4 and
    // bracketed IPv6, rather than relying on error-prone private-IP ranges.
    return !url.username && !url.password && host.includes(".") && !isIP(host) && !internalName;
  } catch {
    return false;
  }
}, { message: "Expected a credential-free HTTPS URL without a local or IP-literal host." });
