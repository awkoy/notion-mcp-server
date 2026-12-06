# Dashboard widget operations (Notion 2026-03-11 API)

The `create_view` operation can add a widget to an existing Notion Dashboard view.
This extends the database-view path without modifying normal database view behavior.

```json
{
  "view_id": "<dashboard-view-id>",
  "data_source_id": "<specific-data-source-id>",
  "name": "Open engineering work",
  "type": "table",
  "where": { "Status": "In Progress" },
  "placement": { "type": "existing_row", "row_index": 0 }
}
```

Only dashboard widget creations use `view_id` and optional `placement`.
Do not combine `view_id` with `database_id`. Pass a valid source ID
even if the target dashboard is hosted on another database.
New rows can omit `row_index`; existing rows require an existing 0-based index.
The connector checks Dashboard type, row membership metadata and capacity
before writing (maximum 4 widgets per row; 12 total). A Dashboard cannot
be nested as a widget.

## Idempotent reconciliation

Use `ensure_dashboard_widget` for repeated automation, first with `dry_run:true`.
It checks the Dashboard's widget memberships; an exact name + source + view type
+ saved filter (+ saved `sorts` and `configuration` when supplied) returns action `existing`.
Property names and internal/encoded property IDs in filters, sorts, and supported
configuration fields (`property_id`, `date_property_id`, `end_date_property_id`, `map_by`,
`x_axis_property_id`, `y_axis_property_id`, `toggle_column_id`) are normalized against
the source schema before comparing. Ambiguous name/ID aliases in a retrieved
schema produce `dashboard_widget_property_alias_ambiguous` rather than an
order-dependent match. If the name matches but any of the requested settings
differ, it fails closed with `dashboard_widget_conflict` naming the drifted fields.
It never assumes a name match proves the filter or source is correct.
Timestamp sort selectors and directions are compared without discarding them.
If Notion omits a caller-requested timestamp sort from saved readback, the
requested ordering is unverified; a same-name widget is held as a conflict
rather than silently treated as existing or created again.

A newly created widget returns an ID even when immediate Notion readback
has not yet reflected the change. `verified:true` requires the returned widget
identity, source, type, dashboard membership and requested saved settings to
match. `verified:false` means reconcile the returned ID and saved settings
before any retry; it does not mean creation failed. This server serializes
Dashboard create and ensure requests by authorization identity and Dashboard ID,
preventing same-process check-then-create races within that authorization.
The selected client is captured before queue admission; replacement clients
using the same token share the queue, while unrelated authorizations and
different dashboards have independent queues. Idle queues and empty pending-ID
partitions are removed; unresolved pending IDs are retained until reconciled.
A later ensure for the same name cannot clear a
pending creation using a different matching widget ID; it is held with
`dashboard_widget_verification_pending` until the original ID is visible.
Conflicting settings on the original ID remain a conflict. The
pending-ID guard lives in memory, not in a distributed transaction: another
server process, a restart, a different credential accessing the same physical
Dashboard, or an external Notion writer can still race. This does not partition
the server-wide provider rate limiter or coordinate external writers.
Keep a stable idempotency_key where supported; reconcile uncertain outcomes
before retrying and do not run cross-case filter migrations.

The Dashboard layout's `configuration.rows[].widgets` is read-only:
the API accepts placement at widget creation, not arbitrary updates to row
geometry. Retrieve views with `verbose:true` to inspect full rows.
Ordinary `get_view` exposes a small `layout` summary for Dashboard
views and `dashboard_view_id` on widget views. Live Notion subscription
and connection permissions may still reject Dashboard API writes.
