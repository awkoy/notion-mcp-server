import type { ZodType } from "zod";

export type OperationName =
  | "create_page"
  | "set_page_title"
  | "set_page_property"
  | "set_page_properties"
  | "archive_page"
  | "trash_page"
  | "restore_page"
  | "search_pages"
  | "get_page"
  | "get_page_markdown"
  | "move_page"
  | "update_page_markdown"
  | "append_blocks"
  | "get_block"
  | "get_block_children"
  | "query_meeting_notes"
  | "update_block"
  | "delete_block"
  | "batch_mixed_blocks"
  | "create_database"
  | "query_database"
  | "update_database"
  | "delete_database"
  | "list_data_sources"
  | "get_data_source"
  | "update_data_source"
  | "delete_data_source"
  | "list_data_source_templates"
  | "list_views"
  | "get_view"
  | "query_view"
  | "create_view"
  | "ensure_dashboard_widget"
  | "update_view"
  | "delete_view"
  | "list_comments"
  | "add_page_comment"
  | "add_discussion_comment"
  | "get_comment"
  | "update_comment"
  | "delete_comment"
  | "list_users"
  | "get_user"
  | "get_bot_user"
  | "get_self"
  | "upload_file"
  | "upload_to_property"
  | "list_file_uploads"
  | "get_file_upload"
  | "get_file_url"
  | "get_image";

export type OperationAccess = "read" | "write";

export type OperationDomain =
  | "pages"
  | "blocks"
  | "databases"
  | "data_sources"
  | "comments"
  | "users"
  | "files"
  | "views";

export type OperationResult<T = unknown> =
  | { ok: true; data: T; warnings?: string[]; idempotency_receipt?: IdempotencyReceipt }
  | { ok: false; error: OperationError; idempotency_receipt?: IdempotencyReceipt };

export type OperationError = {
  upload_state?: { phase: "create" | "send" | "complete"; outcome: "unknown" | "rejected"; file_upload_id?: string; part_number?: number };
  code: string;
  message: string;
  path?: (string | number)[];
  fix?: string;
};

export type BatchItemResult<T = unknown> =
  | { index: number; ok: true; data: T; warnings?: string[] }
  | { index: number; ok: false; error: OperationError };

export type IdempotencyReceipt = {
  decision: "accepted" | "deduplicated";
  /** Present on a deduplicated retry; points back to the original accepted attempt. */
  replay_of?: "original";
};

export type BatchResult<T = unknown> = {
  ok: boolean;
  summary: { total: number; succeeded: number; failed: number };
  results: BatchItemResult<T>[];
  rolled_back?: number;
  /** Created items an atomic batch could not roll back: they are still in Notion. */
  rollback_failures?: RollbackFailure[];
  /** Additive metadata for a keyed batch; omitted for unkeyed batches. */
  idempotency_receipt?: IdempotencyReceipt;
  /** Non-fatal notes about the batch, e.g. a failed rollback or an unknown top-level field that was ignored. */
  warnings?: string[];
};

export type RollbackFailure = {
  /** Position of the created item in `items` and `results`. */
  index: number;
  /** Id of the page, database or view the item created, when its result had one. */
  id?: string;
  error: OperationError;
};

export type BatchEnvelope<T> = {
  items: T[];
  atomic?: boolean;
  idempotency_key?: string;
};

export type RollbackFn = (createdData: unknown) => Promise<void>;

export type OperationDef<TParams = unknown, TResult = unknown> = {
  name: OperationName;
  description: string;
  schema: ZodType<TParams>;
  handler: (params: TParams) => Promise<OperationResult<TResult>>;
  batchable: boolean;
  /** Whether the operation mutates Notion state. `read` ops are side-effect free. */
  access: OperationAccess;
  /** The Notion resource family this operation belongs to. */
  domain: OperationDomain;
  /** Removes or hides content (trash/archive/delete). Defaults to false. */
  destructive?: boolean;
  /**
   * For an operation only some calls of which remove content: given one
   * parsed item, a sentence saying what it would remove, or null when it
   * removes nothing. Such a call is confirmed under NOTION_CONFIRM_DESTRUCTIVE
   * like a `destructive` operation. The operation stays out of the
   * `destructive` access group, which names whole operations, so its handler
   * refuses just the removing calls when that group is blocked.
   */
  destructiveWhen?: (item: Record<string, unknown>) => string | null;
  example: unknown;
  exampleBatch?: unknown;
  rollback?: RollbackFn;
};
