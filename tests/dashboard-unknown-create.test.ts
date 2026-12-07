import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initOperations } from "../src/operations/index.js";
import { dispatch } from "../src/dispatch/index.js";

const stub = {
  dataSources: { retrieve: vi.fn() },
  views: { retrieve: vi.fn(), create: vi.fn() },
};
vi.mock("../src/services/notion.js", () => ({ getClient: async () => stub }));
beforeAll(async () => { await initOperations(); });
beforeEach(() => {
  stub.dataSources.retrieve.mockReset();
  stub.views.retrieve.mockReset();
  stub.views.create.mockReset();
});

function fixture(dashboardId: string) {
  const request = { view_id: dashboardId, data_source_id: "source-uncertain",
    name: "Potential Duplicate", type: "table" };
  const widget = { id: "reconciled-view", name: request.name,
    type: "table", data_source_id: request.data_source_id,
    dashboard_view_id: dashboardId, filter: null };
  let present = false;
  stub.views.retrieve.mockImplementation(async ({ view_id }) =>
    view_id === dashboardId
      ? { id: dashboardId, type: "dashboard", configuration: {
          rows: present ? [{ widgets: [{ view_id: widget.id }] }] : [],
        } }
      : widget);
  return { request, widget, showCreated: () => { present = true; } };
}

describe("unknown-outcome Dashboard creation fencing", () => {
  it("holds after a lost ensure response and blocks raw create_view bypass", async () => {
    const { request, showCreated } = fixture("dash-uncertain-ensure-1");
    stub.views.create.mockRejectedValueOnce(new Error("transport reset after write"));
    const first = await dispatch("ensure_dashboard_widget", request);
    expect(first).toMatchObject({
      ok: false, error: { code: "dashboard_widget_verification_pending" },
    });
    const second = await dispatch("ensure_dashboard_widget", request);
    const raw = await dispatch("create_view", request);
    expect(second).toMatchObject({ ok: false, error: {
      code: "dashboard_widget_verification_pending",
    } });
    expect(raw).toMatchObject({ ok: false, error: {
      code: "dashboard_widget_verification_pending",
    } });
    expect(stub.views.create).toHaveBeenCalledTimes(1);
    showCreated();
    const resolved = await dispatch("ensure_dashboard_widget", request);
    expect(resolved).toMatchObject({ ok: true, data: {
      action: "existing", widget: { id: "reconciled-view" }, verified: true,
    } });
    expect(stub.views.create).toHaveBeenCalledTimes(1);
    stub.views.create.mockResolvedValueOnce({ id: "new-view",
      name: request.name, type: request.type, dashboard_view_id: request.view_id });
    const explicitNew = await dispatch("create_view", request);
    expect(explicitNew.ok).toBe(true);
    expect(stub.views.create).toHaveBeenCalledTimes(2);
  });

  it("holds raw create_view unknown response against both creation routes", async () => {
    const { request, showCreated } = fixture("dash-uncertain-raw-2");
    stub.views.create.mockRejectedValueOnce(new Error("ambiguous HTTP timeout"));
    const first = await dispatch("create_view", request);
    expect(first).toMatchObject({ ok: false, error: {
      code: "dashboard_widget_verification_pending",
    } });
    const nextRaw = await dispatch("create_view", request);
    const nextEnsure = await dispatch("ensure_dashboard_widget", request);
    expect(nextRaw).toMatchObject({ ok: false, error: {
      code: "dashboard_widget_verification_pending",
    } });
    expect(nextEnsure).toMatchObject({ ok: false, error: {
      code: "dashboard_widget_verification_pending",
    } });
    expect(stub.views.create).toHaveBeenCalledTimes(1);
    showCreated();
    const reconciled = await dispatch("ensure_dashboard_widget", request);
    expect(reconciled).toMatchObject({ ok: true, data: {
      action: "existing", verified: true,
    } });
    expect(stub.views.create).toHaveBeenCalledTimes(1);
  });
});
