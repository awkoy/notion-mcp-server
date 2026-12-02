# Scoped Markdown page reads

`get_page_section` is a read-only `notion_read` operation for retrieving one
named heading section without returning the rest of a long Notion page.
It is optional. Existing `get_page_markdown` responses and write operations
are unchanged.

```json
{
  "operation": "get_page_section",
  "payload": {
    "page_id": "<page-id>",
    "heading": "Decisions",
    "heading_level": 2,
    "max_chars": 20000
  }
}
```

The heading text matches the rendered Markdown text exactly (case-sensitive).
Only top-level Markdown headings are eligible, excluding code fences,
blockquotes and comments. A same-level or higher-level heading ends the section;
deeper headings remain inside it. Duplicate matching headings fail rather
than guessing. `heading_level` can disambiguate different heading depths.
Native Notion containers and raw HTML do not share GFM's heading boundary
rules. This operation conservatively rejects **all non-comment raw HTML**,
including inline markup and HTML nested in lists or quotes, rather than
returning an incorrectly scoped section. Raw HTML in heading text is likewise
unsupported. Use `get_page_markdown` or native block reads for those pages.
Fenced/inline code and standalone HTML comments do not trigger this guard.

## Completeness, provenance and limits

For a **successful** result the operation reads the **entire page Markdown twice**
using the selected `markdown_version` (v1 by default, v2 opt-in).
If the first read already fails the heading or section-size checks, no second
read is made. It refuses truncated pages,
unknown/inaccessible blocks, Notion content warnings, missing explicit
completeness metadata and differing snapshots.
It also refuses full sources above one million characters and selections
above `max_chars` (up to 100,000 characters).

A successful response includes only the selected `content`, its SHA-256,
the full-page SHA-256, the matched heading depth and explicit
`markdown_snapshot_verified: true`. This means two full Markdown snapshots
were equal. It is **not** native block ID/revision/parent verification,
attachment byte validation, human ACL proof, or transactional consistency.
Those require independent evidence; use `get_block` /
`get_block_children` and original sources as appropriate.

The benefit is fewer characters returned to the MCP client/model, **not**
less Notion API traffic or proven lower end-to-end latency: two full-page
reads may be slower than one full Markdown read. No automatic switching
between accounts or access scopes, hidden retries, write calls or
background indexing is added.

The operation is nonbatchable to prevent **batch-envelope** read amplification.
It does not limit independent concurrent MCP calls; runtime/API rate controls
must separately constrain their aggregate load.
The usual read-only access/allowlist restrictions still apply.
