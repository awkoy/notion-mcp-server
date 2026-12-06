# Heading-scoped Markdown reads

Use the existing read operation `get_page_markdown` with optional `heading` to
return only one section of a Notion page. This replaces the separate experimental
`get_page_section` operation; ordinary unscoped reads are unchanged.

```json
{
  "operation": "get_page_markdown",
  "payload": {
    "page_id": "<page-id>",
    "heading": "Decisions",
    "heading_level": 2,
    "max_chars": 20000,
    "markdown_version": "v1"
  }
}
```

One `pages.retrieveMarkdown` call supplies the rendered Markdown. Selection
uses Markdown heading boundaries: the next heading of the same or higher level
ends the section; lower-level headings remain inside it. Matches are exact and
case-sensitive after normalizing whitespace and Unicode NFC and removing a trailing Notion
attribute suffix such as `{color="blue"}` or `{toggle="true"}`.
Duplicate headings fail unless `heading_level` makes the selection unique.

## Safety and limitations

The selected range is checked for native HTML containers, including inline
markup that a Markdown AST may not treat as a standalone block. Tables, toggles,
callouts and other native containers *inside that section* fail closed because
Markdown headings cannot independently establish their native block scope.
Unrelated containers outside the selected range are not an error.
HTML comments, fenced/inline code and self-closing Notion mention tags
are not treated as container boundaries.

Scoped reads require explicit `truncated: false` and `unknown_block_ids: []`
from the upstream response. Both fields are required by the pinned Notion API
and SDK; missing or malformed values are not evidence of completeness.
Warnings may be absent or an empty array, but malformed or nonempty warnings
also refuse selection. Ordinary unscoped reads retain their existing response
defaults for compatibility. Max source length is 1,000,000 characters and
`max_chars` is bounded to 1 through 100,000. Errors include the reason and
a suggested corrective action.

A successful result contains `page_id`, selected `markdown`,
`heading_text`, `heading_level`, `truncated:false` and
`unknown_block_ids:[]`. No second read, hashes, invented provenance fields
or background indexing are performed. This is not native block identity,
attachment-byte validation, ACL proof or a consistent revision snapshot.

Leading YAML/TOML frontmatter-like delimiters (`---` or `+++`) make heading
scope ambiguous, even when the first line might be an ordinary thematic break.
Scoped reads refuse these pages; use the unscoped read or native blocks instead.

Ordinary unscoped reads remain batchable. A batch containing any heading-scoped
item is rejected before any read, including mixed scoped/unscoped batches.
Call scoped reads separately to preserve the per-response Markdown limit.
Use `get_block` or `get_block_children` when native structure matters.
