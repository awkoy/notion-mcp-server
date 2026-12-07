import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const stub = { pages: { create: vi.fn(), update: vi.fn() }, dataSources: { retrieve: vi.fn() } };
const getClient = vi.fn(async () => stub);
vi.mock("../src/services/notion.js", () => ({ getClient: () => getClient() }));
import { initOperations } from "../src/operations/index.js";
import { dispatch } from "../src/dispatch/index.js";

beforeAll(async () => { await initOperations(); });
beforeEach(() => {
  vi.clearAllMocks();
  stub.pages.create.mockResolvedValue({ object: "page", id: "p-1", properties: {} });
  stub.pages.update.mockResolvedValue({ object: "page", id: "p-1", properties: {} });
});

const operations = ["create_page", "update_page"] as const;
const fields = ["icon", "cover"] as const;
const base = (op: typeof operations[number]) => op === "create_page"
  ? { parent: { type: "page_id", page_id: "root" }, title: "Synthetic fixture" }
  : { page_id: "p-1" };
const external = (url: string) => ({ type: "external", external: { url } });
const assertNoSdk = () => {
  expect(getClient).not.toHaveBeenCalled();
  expect(stub.pages.create).not.toHaveBeenCalled();
  expect(stub.pages.update).not.toHaveBeenCalled();
  expect(stub.dataSources.retrieve).not.toHaveBeenCalled();
};

describe("external page presentation URL contract", () => {
  it("rejects unknown update_page fields before accessing the SDK", async () => {
    for (const input of [
      { page_id: "p-1", is_locked: true, unexpected: "silently-lost" },
      { page_id: "p-1", erase_content: true, eraze_content: false },
      { page_id: "p-1", icon: { type: "emoji", emoji: "⚖️" }, is_loked: true },
    ]) {
      const result = await dispatch("update_page", input);
      expect(result.ok).toBe(false);
      assertNoSdk();
    }
  });

  describe.each(operations)("%s", (op) => {
    it.each(fields)("rejects username/password userinfo in %s before SDK access", async (field) => {
      for (const url of [
        "https://fixture-user:fixture-password@example.com/image.png",
        "https://fixture-user@example.com/image.png",
        "https://:fixture-password@example.com/image.png",
        "https://fixture%40user:p%40ss@example.com/image.png",
      ]) {
        const result = await dispatch(op, { ...base(op), [field]: external(url) });
        expect(result.ok).toBe(false);
        assertNoSdk();
      }
    });

    it.each(fields)("rejects non-HTTPS or malformed %s URLs without throwing or SDK access", async (field) => {
      for (const url of [
        "http://example.com/image.png",
        "file:///tmp/image.png",
        "data:image/png;base64,aaa",
        "not-a-url",
      ]) {
        const result = await dispatch(op, { ...base(op), [field]: external(url) });
        expect(result.ok).toBe(false);
        assertNoSdk();
      }
    });

    it.each(fields)("rejects obvious local and IP-literal %s destinations before SDK access", async (field) => {
      for (const url of [
        "https://localhost/image.png",
        "https://printer.lan/image.png",
        "https://metadata.google.internal/latest",
        "https://127.0.0.1/image.png",
        "https://0x7f000001/image.png",
        "https://169.254.169.254/latest/meta-data",
        "https://[::1]/image.png",
        "https://intranet/image.png",
      ]) {
        const result = await dispatch(op, { ...base(op), [field]: external(url) });
        expect(result.ok).toBe(false);
        assertNoSdk();
      }
    });

    it.each(fields)("forwards valid HTTPS %s URLs unchanged", async (field) => {
      for (const url of [
        "https://example.com/image.png",
        "https://cdn.example.com/assets/@2x/image.png?label=a@b&width=128",
        "https://example.com/image.png?redirect=https%3A%2F%2Fcdn.example.com%2Fimage.png",
      ]) {
        const result = await dispatch(op, { ...base(op), [field]: external(url) });
        expect(result.ok).toBe(true);
        const sdkCall = op === "create_page" ? stub.pages.create : stub.pages.update;
        expect(sdkCall).toHaveBeenLastCalledWith(expect.objectContaining({
          [field]: external(url),
        }));
      }
      const sdkCall = op === "create_page" ? stub.pages.create : stub.pages.update;
      expect(sdkCall).toHaveBeenCalledTimes(3);
      expect(op === "create_page" ? stub.pages.update : stub.pages.create).not.toHaveBeenCalled();
    });
  });
});
