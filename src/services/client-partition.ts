import { createHmac, randomBytes } from "node:crypto";

// Per-process opaque authorization identity; never expose or persist a token
// or digest. The same token returning after a client switch keeps its hold.
const secret = randomBytes(32);
const keys = new WeakMap<object, string | symbol>();
export function bindClientAuthorization(client: object, token: string): void {
  keys.set(client, createHmac("sha256", secret).update(token).digest("hex"));
}
export function clientAuthorizationPartition(client: object): string | symbol {
  let key = keys.get(client);
  if (key === undefined) {
    // Unknown/test client: isolate by object identity, not a global default.
    key = Symbol("client-partition");
    keys.set(client, key);
  }
  return key;
}
