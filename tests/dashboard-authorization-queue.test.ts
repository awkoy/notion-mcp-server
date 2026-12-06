import { beforeAll, describe, expect, it, vi } from "vitest";
import { bindClientAuthorization, clientAuthorizationPartition } from "../src/services/client-partition.js";
import { initOperations } from "../src/operations/index.js";
import { dispatch } from "../src/dispatch/index.js";

const make = (token: string) => {
  const client = { views: { retrieve: vi.fn(), create: vi.fn() }, dataSources: { retrieve: vi.fn() } };
  bindClientAuthorization(client, token);
  return client;
};
let active: ReturnType<typeof make>;
vi.mock("../src/services/notion.js", () => ({ getClient: async () => active }));
beforeAll(async () => { await initOperations(); });
const request = { view_id: "same-dashboard", data_source_id: "source", name: "Widget", type: "table" };
const dashboard = (id: string, ids: string[] = []) => ({
  id, type: "dashboard", configuration: { rows: ids.length ? [{ widgets: ids.map(view_id => ({ view_id })) }] : [] },
});
const child = (id: string, name = "Widget", dash = request.view_id) => ({
  id, name, type: "table", data_source_id: "source", dashboard_view_id: dash, filter: null,
});
function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
// A turn boundary, not a timing estimate: all runnable microtasks can finish
// while the explicitly deferred provider request stays blocked.
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

describe("authorization-scoped dashboard serialization", () => {
  it.each(["ensure_dashboard_widget", "create_view"] as const)(
    "another authorization's %s progresses despite a blocked ensure on the same textual dashboard ID",
    async op => {
      const a = make("cross-auth-a-" + op), b = make("cross-auth-b-" + op);
      const entered = gate(), blocked = gate();
      a.views.retrieve.mockImplementation(async () => {
        entered.release();
        await blocked.promise;
        return dashboard(request.view_id);
      });
      b.views.retrieve.mockResolvedValue(dashboard(request.view_id));
      b.views.create.mockResolvedValue(child("b-widget"));
      active = a;
      const first = dispatch("ensure_dashboard_widget", { ...request, dry_run: true });
      await entered.promise;
      active = b;
      const second = dispatch(op, op === "ensure_dashboard_widget" ? { ...request, dry_run: true } : request);
      let secondDone = false;
      void second.then(() => { secondDone = true; });
      try {
        await turn();
        expect(secondDone).toBe(true);
        expect(b.views.retrieve).toHaveBeenCalledTimes(1);
      } finally {
        blocked.release();
        await Promise.all([first, second]);
      }
      expect(await second).toMatchObject({ ok: true });
    }
  );

  it("serializes both entrypoints for the same token and captures the queued client's authorization", async () => {
    const a = make("shared-token"), replacement = make("shared-token"), c = make("unrelated-token");
    const entered = gate(), blocked = gate();
    a.views.retrieve.mockImplementation(async () => {
      entered.release();
      await blocked.promise;
      return dashboard(request.view_id);
    });
    replacement.views.retrieve.mockResolvedValue(dashboard(request.view_id));
    replacement.views.create.mockResolvedValue(child("replacement-widget"));
    c.views.retrieve.mockResolvedValue(dashboard(request.view_id));
    c.views.create.mockResolvedValue(child("wrong-client"));
    active = a;
    const first = dispatch("ensure_dashboard_widget", { ...request, dry_run: true });
    await entered.promise;
    active = replacement;
    const second = dispatch("create_view", request);
    try {
      await turn();
      expect(replacement.views.retrieve).not.toHaveBeenCalled();
      active = c;
    } finally {
      blocked.release();
      await Promise.all([first, second]);
    }
    expect(await second).toMatchObject({ ok: true });
    expect(replacement.views.create).toHaveBeenCalledTimes(1);
    expect(c.views.retrieve).not.toHaveBeenCalled();
    expect(c.views.create).not.toHaveBeenCalled();
  });

  it("does not serialize different dashboards even for the same token", async () => {
    const a = make("one-token-two-dashboards");
    const entered = gate(), blocked = gate();
    a.views.retrieve.mockImplementation(async ({ view_id }) => {
      if (view_id === request.view_id) {
        entered.release(); await blocked.promise;
      }
      return dashboard(view_id);
    });
    active = a;
    const first = dispatch("ensure_dashboard_widget", { ...request, dry_run: true });
    await entered.promise;
    const second = dispatch("ensure_dashboard_widget", { ...request, view_id: "other-dashboard", dry_run: true });
    let done = false;
    void second.then(() => { done = true; });
    try {
      await turn();
      expect(done).toBe(true);
    } finally {
      blocked.release();
      await Promise.all([first, second]);
    }
  });
});

// Capture only maps that receive this synthetic partition key. No production
// diagnostics or raw credentials need to be exported.
function trackPartition(client: object) {
  const key = clientAuthorizationPartition(client);
  const maps = new Set<Map<unknown, unknown>>();
  const original = Map.prototype.set;
  const spy = vi.spyOn(Map.prototype, "set").mockImplementation(function(this: Map<unknown, unknown>, k, v) {
    if (k === key) maps.add(this);
    return original.call(this, k, v);
  });
  return { retained: () => [...maps].filter(map => map.has(key)).length, restore: () => spy.mockRestore() };
}

describe("authorization partition lifecycle", () => {
  it("retains no empty partition after dry run or a rejected dashboard read", async () => {
    const a = make("cleanup-read-only");
    active = a;
    const tracker = trackPartition(a);
    try {
      a.views.retrieve.mockResolvedValueOnce(dashboard(request.view_id)).mockRejectedValueOnce(new Error("synthetic read failure"));
      expect(await dispatch("ensure_dashboard_widget", { ...request, dry_run: true })).toMatchObject({ ok: true });
      await turn();
      expect(tracker.retained()).toBe(0);
      expect(await dispatch("ensure_dashboard_widget", request)).toMatchObject({ ok: false });
      await turn();
      expect(tracker.retained()).toBe(0);
    } finally { tracker.restore(); }
  });

  it("retains genuine uncertain IDs until each exact widget is reconciled, then removes the partition", async () => {
    const a = make("cleanup-pending");
    active = a;
    const tracker = trackPartition(a);
    const one = child("one", "One"), two = child("two", "Two");
    try {
      a.views.retrieve.mockResolvedValue(dashboard(request.view_id));
      a.views.create.mockResolvedValueOnce(one).mockResolvedValueOnce(two);
      for (const name of ["One", "Two"]) {
        expect(await dispatch("ensure_dashboard_widget", { ...request, name })).toMatchObject({ ok: true, data: { verified: false } });
      }
      await turn();
      expect(tracker.retained()).toBe(1);
      a.views.retrieve.mockImplementation(async ({ view_id }) =>
        view_id === request.view_id ? dashboard(view_id, ["one"]) : one);
      expect(await dispatch("ensure_dashboard_widget", { ...request, name: "One" })).toMatchObject({ ok: true, data: { action: "existing" } });
      expect(await dispatch("ensure_dashboard_widget", { ...request, name: "Two" })).toMatchObject({ ok: false, error: { code: "dashboard_widget_verification_pending" } });
      await turn();
      expect(tracker.retained()).toBe(1);
      a.views.retrieve.mockImplementation(async ({ view_id }) =>
        view_id === request.view_id ? dashboard(view_id, ["one", "two"]) : view_id === "one" ? one : two);
      expect(await dispatch("ensure_dashboard_widget", { ...request, name: "Two" })).toMatchObject({ ok: true, data: { action: "existing" } });
      await turn();
      expect(tracker.retained()).toBe(0);
      expect(a.views.create).toHaveBeenCalledTimes(2);
    } finally { tracker.restore(); }
  });

  it("does not lose an uncertain creation when another dashboard reconciles the last earlier pending entry", async () => {
    const a = make("cleanup-race");
    active = a;
    const tracker = trackPartition(a);
    const one = child("first", "First"), two = child("second", "Second", "other-dashboard");
    const entered = gate(), blocked = gate();
    try {
      a.views.retrieve.mockResolvedValue(dashboard(request.view_id));
      a.views.create.mockResolvedValueOnce(one);
      expect(await dispatch("ensure_dashboard_widget", { ...request, name: "First" })).toMatchObject({ ok: true, data: { verified: false } });
      a.views.retrieve.mockImplementation(async ({ view_id }) =>
        view_id === request.view_id ? dashboard(view_id, ["first"]) :
          view_id === "first" ? one : dashboard("other-dashboard"));
      a.views.create.mockImplementationOnce(async () => {
        entered.release(); await blocked.promise; return two;
      });
      const other = { ...request, view_id: "other-dashboard", name: "Second" };
      const inFlight = dispatch("ensure_dashboard_widget", other);
      await entered.promise;
      try {
        expect(await dispatch("ensure_dashboard_widget", { ...request, name: "First" })).toMatchObject({ ok: true, data: { action: "existing" } });
      } finally {
        blocked.release();
        await inFlight;
      }
      expect(await inFlight).toMatchObject({ ok: true, data: { verified: false } });
      expect(await dispatch("ensure_dashboard_widget", other)).toMatchObject({ ok: false, error: { code: "dashboard_widget_verification_pending" } });
      expect(a.views.create).toHaveBeenCalledTimes(2);
      await turn();
      expect(tracker.retained()).toBe(1);
    } finally { tracker.restore(); }
  });
});
