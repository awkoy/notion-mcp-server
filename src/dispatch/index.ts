import { z } from "zod";
import { getOperation } from "../operations/registry.js";
import type {
  BatchItemResult,
  BatchResult,
  OperationDef,
  OperationError,
  OperationResult,
  RollbackFailure,
} from "../operations/types.js";
import { begin, beginSingle, complete, release } from "./idempotency.js";
import { mapWithConcurrency } from "./concurrency.js";
import { withCallContext } from "../services/call-context.js";
import { buildValidationError } from "../utils/learning-error.js";
import { partlyAppliedError, toErrorEnvelope } from "../utils/error.js";
import {
  isOperationAllowed,
  operationNotAllowedError,
  enabledOperationNames,
} from "../operations/access.js";

const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 10;

type RawPayload = unknown;

type BatchPayload = {
  items: unknown[];
  atomic?: boolean;
  idempotency_key?: string;
  concurrency?: number;
};

function isBatchPayload(payload: RawPayload): payload is BatchPayload {
  return (
    typeof payload === "object" &&
    payload !== null &&
    Array.isArray((payload as BatchPayload).items)
  );
}

const BATCH_ENVELOPE_KEYS = new Set(["items", "atomic", "idempotency_key", "concurrency"]);

/**
 * The keys a schema accepts at its top level, when it is a plain object
 * (possibly behind preprocess / optional wrappers). Undefined for anything
 * else — a loose object, a union — so no warning is ever produced for them.
 */
function acceptedKeys(schema: unknown): string[] | undefined {
  let current: unknown = schema;
  for (let depth = 0; depth < 12; depth++) {
    const def = (current as { _zod?: { def?: Record<string, unknown> } })?._zod?.def;
    if (!def) return undefined;
    switch (def.type) {
      case "object":
        if (def.catchall) return undefined;
        return Object.keys(def.shape as Record<string, unknown>);
      case "pipe": {
        // z.preprocess(fn, schema) keeps the object in `out`; schema.transform(fn) in `in`.
        const out = acceptedKeys(def.out);
        return out ?? acceptedKeys(def.in);
      }
      case "optional":
      case "nullable":
      case "default":
      case "prefault":
      case "nonoptional":
      case "readonly":
      case "catch":
        current = def.innerType;
        break;
      default:
        return undefined;
    }
  }
  return undefined;
}

/**
 * z.object strips keys it does not know, so a misspelt or misplaced field
 * silently does nothing. Rather than reject the call (an extra round-trip
 * when everything else was right), run it and say what was ignored.
 */
function unknownKeyWarning(def: OperationDef, payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
  const accepted = acceptedKeys(def.schema);
  if (!accepted) return undefined;
  const allowed = new Set(accepted);
  const unknown = Object.keys(payload).filter((k) => !allowed.has(k));
  if (unknown.length === 0) return undefined;
  const list = unknown.map((k) => `"${k}"`).join(", ");
  return `Ignored unknown field${unknown.length > 1 ? "s" : ""} ${list}. ${def.name} accepts: ${accepted.join(", ")}.`;
}

function withWarning<T extends { ok: boolean }>(result: T, warning: string | undefined): T {
  if (!warning || !result.ok) return result;
  const existing = (result as { warnings?: string[] }).warnings ?? [];
  return { ...result, warnings: [warning, ...existing] };
}

function unknownOperationError(name: string): OperationError {
  return {
    code: "unknown_operation",
    message: `Unknown operation: "${name}". Use notion_describe with a valid operation name, or check the notion://operations resource for the available list.`,
    fix: `Available operations: ${enabledOperationNames().join(", ")}`,
  };
}

export async function dispatch(
  operationName: string,
  payload: RawPayload
): Promise<OperationResult | BatchResult> {
  const def = getOperation(operationName);
  if (!def) {
    return { ok: false, error: unknownOperationError(operationName) };
  }

  if (!isOperationAllowed(operationName)) {
    return { ok: false, error: operationNotAllowedError(operationName) };
  }

  if (isBatchPayload(payload)) {
    if (!def.batchable) {
      // batch_mixed_blocks looks batch-shaped but uses its own `operations[]`
      // envelope (mixed op kinds, no per-item rollback). Point callers at the
      // right shape instead of the generic not_batchable message.
      if (operationName === "batch_mixed_blocks") {
        return {
          ok: false,
          error: {
            code: "wrong_envelope",
            message:
              'batch_mixed_blocks uses its own envelope: { operations: [{ op: "append"|"update"|"delete", ... }] }. The universal { items: [...] } envelope does not apply here.',
            fix: 'Wrap your operations as { operations: [{ op: "append", block_id, markdown }, { op: "update", ... }, { op: "delete", ... }] }. Or use the items[] form on append_blocks / update_block / delete_block for single-kind batches.',
          },
        };
      }
      return {
        ok: false,
        error: {
          code: "not_batchable",
          message: `Operation "${operationName}" does not support batch mode.`,
          fix: "Call it with a single payload object instead of { items: [...] }.",
        },
      };
    }
    return runBatch(def, payload);
  }

  return runSingle(def, payload);
}

// Run the handler once. Each Notion request it sends is paced and retried on
// its own (PacedClient in services/notion.ts), so the handler is never run
// again. A write that fails after one of its requests changed something in
// Notion says so in its error, so the model does not repeat the whole call.
function runHandlerWithLimitAndRetry(
  def: OperationDef,
  params: unknown
): Promise<OperationResult> {
  return withCallContext(def.access, async (call) => {
    const partly = () => def.access === "write" && call.wrote;
    try {
      const result = await def.handler(params);
      if (result.ok || !partly()) return result;
      return { ...result, error: partlyAppliedError(result.error) };
    } catch (error) {
      if (!partly()) throw error;
      return { ok: false, error: partlyAppliedError(toErrorEnvelope(error)) };
    }
  });
}

const INVALID_IDEMPOTENCY_KEY: OperationResult = {
  ok: false,
  error: {
    code: "invalid_idempotency_key",
    message: "idempotency_key must be a non-empty string.",
    fix: "Use a stable non-empty string for retries of the same request, or omit idempotency_key.",
  },
};

const isValidIdempotencyKey = (key: unknown): key is string =>
  typeof key === "string" && key.trim() !== "";

/** The error for a key that is bound to another request, or still running. */
function admissionRefusal(action: "conflict" | "pending", boundTo: string): OperationResult {
  if (action === "conflict") {
    return {
      ok: false,
      error: {
        code: "idempotency_conflict",
        message: `The idempotency key is already bound to a different ${boundTo}.`,
        fix: "Retry the original request unchanged, or use a new idempotency key for a different mutation.",
      },
    };
  }
  return {
    ok: false,
    error: {
      code: "idempotency_in_progress",
      message: "A request with this idempotency key and payload is already in progress.",
      fix: "Wait for the in-flight request to finish, then retry the same request.",
    },
  };
}

const READ_IDEMPOTENCY_WARNING =
  "Ignored idempotency_key: it applies to write operations, and a read is safe to repeat.";

async function runSingle(
  def: OperationDef,
  payload: RawPayload
): Promise<OperationResult> {
  if (typeof payload !== "object" || payload === null || !("idempotency_key" in payload)) {
    return runSingleUnkeyed(def, payload);
  }
  // The key belongs to the call, not to the operation: it never reaches the
  // schema, the handler or Notion.
  const { idempotency_key: rawKey, ...rest } = payload as Record<string, unknown>;
  // Clients that fill every optional field send null for "no key".
  if (rawKey == null) return runSingleUnkeyed(def, rest);
  if (!isValidIdempotencyKey(rawKey)) return INVALID_IDEMPOTENCY_KEY;
  if (def.access === "read") {
    return withWarning(await runSingleUnkeyed(def, rest), READ_IDEMPOTENCY_WARNING);
  }

  // A payload that fails validation never reaches Notion, so the key is not
  // taken: the corrected retry can use the same key.
  const parsed = def.schema.safeParse(rest);
  if (!parsed.success) {
    return { ok: false, error: buildValidationError(def, parsed.error) };
  }

  const admission = beginSingle(def.name, rawKey, rest);
  if (admission.action === "deduplicated") {
    return {
      ...(admission.result as OperationResult),
      idempotency_receipt: { decision: "deduplicated", replay_of: "original" },
    };
  }
  if (admission.action === "conflict" || admission.action === "pending") {
    return admissionRefusal(admission.action, "operation or payload");
  }

  // The result is kept whatever it is, an error included: once the handler
  // has run, Notion may have changed, and the same key must not run it again.
  let completed = false;
  try {
    const result = await runParsed(def, parsed.data, rest);
    const accepted: OperationResult = { ...result, idempotency_receipt: { decision: "accepted" } };
    complete(admission.key, admission.fingerprint, accepted);
    completed = true;
    return accepted;
  } finally {
    if (!completed) release(admission.key, admission.fingerprint);
  }
}

async function runSingleUnkeyed(
  def: OperationDef,
  payload: RawPayload
): Promise<OperationResult> {
  const parsed = def.schema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, error: buildValidationError(def, parsed.error) };
  }
  return runParsed(def, parsed.data, payload);
}

async function runParsed(
  def: OperationDef,
  params: unknown,
  payload: RawPayload
): Promise<OperationResult> {
  try {
    const result = await runHandlerWithLimitAndRetry(def, params);
    return withWarning(result, unknownKeyWarning(def, payload));
  } catch (error) {
    return { ok: false, error: toErrorEnvelope(error) };
  }
}

async function runBatch(
  def: OperationDef,
  payload: BatchPayload
): Promise<BatchResult | OperationResult> {
  const atomic = payload.atomic === true;
  // Linked-database view creation also appends a page block, but the API
  // returns only a view/database identity, not the new block ID. Deleting the
  // view on rollback does not undo that page mutation. Fail before any item
  // executes rather than promising a partially atomic batch.
  if (atomic && def.name === "create_view" && payload.items.some((item) =>
    !!item && typeof item === "object" && !Array.isArray(item) &&
    (item as Record<string, unknown>).create_database != null)) {
    return { ok: false, error: {
      code: "atomic_linked_database_unsupported",
      message: "Atomic create_view batches cannot include create_database: the linked block has no verified rollback identity.",
      fix: "Create the linked database separately, verify its page block identity, then batch independent view operations.",
    } };
  }
  const rawIdempotencyKey = payload.idempotency_key as unknown;
  // Clients that fill every optional field send null for "no key"; before
  // keys were validated, null meant exactly that.
  if (rawIdempotencyKey == null) return (await runItems(def, payload, atomic)).result;

  if (!isValidIdempotencyKey(rawIdempotencyKey)) return INVALID_IDEMPOTENCY_KEY;

  const admission = begin(def.name, rawIdempotencyKey, payload.items, atomic);
  if (admission.action === "deduplicated") {
    return {
      ...(admission.result as BatchResult),
      idempotency_receipt: { decision: "deduplicated", replay_of: "original" },
    };
  }
  if (admission.action === "conflict" || admission.action === "pending") {
    return admissionRefusal(admission.action, "operation, items payload, or atomic mode");
  }

  // Until complete() runs, the key is pending and blocks every retry; release
  // it on any other way out so a throw or an all-invalid batch can be retried.
  let completed = false;
  try {
    const { result, ran } = await runItems(def, payload, atomic);
    // No item reached Notion (every one failed validation): there is no side
    // effect to protect, and caching the failure would make the corrected
    // retry need a new key.
    if (!ran) return result;
    const acceptedResult: BatchResult = {
      ...result,
      idempotency_receipt: { decision: "accepted" },
    };
    complete(admission.key, admission.fingerprint, acceptedResult);
    completed = true;
    return acceptedResult;
  } finally {
    if (!completed) release(admission.key, admission.fingerprint);
  }
}

/** Run a batch's items; `ran` says whether any of them reached its handler. */
async function runItems(
  def: OperationDef,
  payload: BatchPayload,
  atomic: boolean
): Promise<{ result: BatchResult; ran: boolean }> {
  // Atomic mode requires serial execution: with concurrency > 1, the `aborted`
  // flag is set only after the first failure resolves, but other workers have
  // already started in-flight requests, so later items execute when they
  // shouldn't. Force concurrency=1 to make the abort barrier reliable.
  const requested = payload.concurrency ?? DEFAULT_CONCURRENCY;
  const concurrency = atomic ? 1 : Math.max(1, Math.min(requested, MAX_CONCURRENCY));
  const items = payload.items;
  const createdForRollback: { item: BatchItemResult }[] = [];

  let aborted = false;
  let ran = false;
  const results = await mapWithConcurrency(items, concurrency, async (item, index) => {
    if (aborted) {
      return {
        index,
        ok: false as const,
        error: {
          code: "aborted",
          message: "Skipped: a prior item failed in atomic batch.",
        },
      };
    }

    const parsed = def.schema.safeParse(item);
    if (!parsed.success) {
      const failure: BatchItemResult = {
        index,
        ok: false,
        error: buildValidationError(def, parsed.error),
      };
      if (atomic) aborted = true;
      return failure;
    }

    ran = true;
    try {
      const result = await runHandlerWithLimitAndRetry(def, parsed.data);
      if (result.ok) {
        const warning = unknownKeyWarning(def, item);
        const warnings = [...(warning ? [warning] : []), ...(result.warnings ?? [])];
        const success: BatchItemResult = {
          index,
          ok: true,
          data: result.data,
          ...(warnings.length ? { warnings } : {}),
        };
        if (atomic && def.rollback) createdForRollback.push({ item: success });
        return success;
      }
      const failure: BatchItemResult = {
        index,
        ok: false,
        error: result.error,
      };
      if (atomic) aborted = true;
      return failure;
    } catch (error) {
      const failure: BatchItemResult = {
        index,
        ok: false,
        error: toErrorEnvelope(error),
      };
      if (atomic) aborted = true;
      return failure;
    }
  });

  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;

  let rolledBack: number | undefined;
  const rollbackFailures: RollbackFailure[] = [];
  if (atomic && failed > 0 && def.rollback && createdForRollback.length > 0) {
    rolledBack = 0;
    for (const { item } of createdForRollback) {
      if (!item.ok) continue;
      try {
        await def.rollback(item.data);
        rolledBack++;
      } catch (error) {
        // The batch still returns its original failure; the item that could
        // not be undone is named so the caller can find and remove it.
        const id = (item.data as { id?: unknown } | null)?.id;
        rollbackFailures.push({
          index: item.index,
          ...(typeof id === "string" ? { id } : {}),
          error: toErrorEnvelope(error),
        });
      }
    }
  }

  const envelopeUnknown = Object.keys(payload).filter((k) => !BATCH_ENVELOPE_KEYS.has(k));
  const warnings = [
    ...(rollbackFailures.length
      ? [
          `Rollback failed for ${rollbackFailures.length} item${rollbackFailures.length > 1 ? "s" : ""} the batch created (${rollbackFailures.map((f) => `index ${f.index}${f.id ? `, id ${f.id}` : ""}`).join("; ")}). ${rollbackFailures.length > 1 ? "They are" : "It is"} still in Notion: see rollback_failures, then remove or keep ${rollbackFailures.length > 1 ? "them" : "it"}.`,
        ]
      : []),
    ...(envelopeUnknown.length
      ? [
          `Ignored unknown batch field${envelopeUnknown.length > 1 ? "s" : ""} ${envelopeUnknown.map((k) => `"${k}"`).join(", ")}. A batch payload accepts: items, atomic, concurrency, idempotency_key.`,
        ]
      : []),
  ];
  const batchResult: BatchResult = {
    ok: failed === 0,
    summary: { total: results.length, succeeded, failed },
    results,
    ...(rolledBack !== undefined ? { rolled_back: rolledBack } : {}),
    ...(rollbackFailures.length ? { rollback_failures: rollbackFailures } : {}),
    ...(warnings.length ? { warnings } : {}),
  };

  return { result: batchResult, ran };
}

export const BATCH_ENVELOPE_HELP = `Batch mode: pass { items: [...], atomic?: boolean, idempotency_key?: string, concurrency?: 1-10 }. Each item is validated independently; failures are reported per-item. atomic:true forces serial execution (concurrency=1) and triggers best-effort rollback of created entities on first failure; subsequent items are skipped with code:"aborted", and any created item that could not be rolled back is listed in rollback_failures with its index and id.`;

export const _internal = { isBatchPayload, acceptedKeys, unknownKeyWarning };

// Re-export Zod for downstream operation files to share a single version
export { z };
