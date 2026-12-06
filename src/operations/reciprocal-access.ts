import { normalizeNotionId } from "../schema/id.js";
import { isOperationAllowed } from "./access.js";
import type { OperationError } from "./types.js";

export const RECIPROCAL_TARGETS_ENV = "NOTION_ALLOWED_RECIPROCAL_TARGETS";

/** Only an operator-configured grant, never request-supplied permission, can
 * authorize the implicit second schema write. Ordinary Notion token
 * permissions remain necessary; this local gate cannot grant them. */
export function reciprocalTargetAccessError(properties: unknown): OperationError | undefined {
  if (!properties || typeof properties !== "object") return;
  const targets = new Set<string>();
  for (const value of Object.values(properties)) {
    if (!value || typeof value !== "object" || value.type !== "relation") continue;
    const relation = value.relation;
    const id: unknown = relation?.data_source_id;
    if (relation?.type === "dual_property" && typeof id === "string") {
      targets.add(normalizeNotionId(id));
    }
  }
  if (!targets.size) return;
  const allowed = new Set((process.env[RECIPROCAL_TARGETS_ENV] ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean).map((id) => normalizeNotionId(id)));
  if (!isOperationAllowed("update_data_source") || [...targets].some((id) => !allowed.has(id))) {
    return {
      code: "operation_not_allowed",
      message: "Reciprocal relation requires a separate operator grant for every target data source.",
      fix: "Enable update_data_source and configure NOTION_ALLOWED_RECIPROCAL_TARGETS with exact authorized target IDs, or use single_property.",
    };
  }
}
