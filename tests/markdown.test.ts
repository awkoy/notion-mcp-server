import { describe, it, expect } from "vitest";
import { parseMarkdownToBlocks } from "../src/markdown/parse.js";

type Block = { type: string; [k: string]: any };

function richText(block: Block): any[] {
  return block[block.type].rich_text;
}

describe("parseMarkdownToBlocks", () => {
  it("returns empty array for blank input", () => {
    expect(parseMarkdownToBlocks("")).toEqual([]);
    expect(parseMarkdownToBlocks("   \n\n  ")).toEqual([]);
  });

  it("parses a paragraph", () => {
    const [b] = parseMarkdownToBlocks("hello world") as Block[];
    expect(b.type).toBe("paragraph");
    expect(richText(b)[0].text.content).toBe("hello world");
  });

  it("parses headings (h1, h2, h3, h4) and clamps deeper levels to h4", () => {
    const blocks = parseMarkdownToBlocks("# A\n## B\n### C\n#### D") as Block[];
    expect(blocks.map((b) => b.type)).toEqual([
      "heading_1",
      "heading_2",
      "heading_3",
      "heading_4",
    ]);
  });

  it("parses bulleted and numbered list items", () => {
    const blocks = parseMarkdownToBlocks(
      "- one\n- two\n\n1. first\n2. second"
    ) as Block[];
    expect(blocks.map((b) => b.type)).toEqual([
      "bulleted_list_item",
      "bulleted_list_item",
      "numbered_list_item",
      "numbered_list_item",
    ]);
  });

  it("parses to-do items with checked state", () => {
    const blocks = parseMarkdownToBlocks("- [ ] open\n- [x] done") as Block[];
    expect(blocks.map((b) => b.type)).toEqual(["to_do", "to_do"]);
    expect(blocks[0].to_do.checked).toBe(false);
    expect(blocks[1].to_do.checked).toBe(true);
  });

  it("parses a quote with nested children", () => {
    const blocks = parseMarkdownToBlocks("> first line\n>\n> second line") as Block[];
    expect(blocks[0].type).toBe("quote");
    expect(blocks[0].quote.rich_text[0].text.content).toBe("first line");
    expect(blocks[0].quote.children?.[0]?.type).toBe("paragraph");
  });

  it("parses a fenced code block with language normalization", () => {
    const [b] = parseMarkdownToBlocks(
      "```ts\nconst x = 1;\n```"
    ) as Block[];
    expect(b.type).toBe("code");
    expect(b.code.language).toBe("typescript");
    expect(b.code.rich_text[0].text.content).toBe("const x = 1;");
  });

  it("falls back to plain text for unknown languages", () => {
    const [b] = parseMarkdownToBlocks("```weirdlang\nhi\n```") as Block[];
    expect(b.code.language).toBe("plain text");
  });

  it("parses thematic break as divider", () => {
    const [b] = parseMarkdownToBlocks("---") as Block[];
    expect(b.type).toBe("divider");
  });

  it("parses inline annotations (bold, italic, strikethrough, code)", () => {
    const [b] = parseMarkdownToBlocks(
      "**bold** *italic* ~~strike~~ `code`"
    ) as Block[];
    const rts = richText(b);
    const bold = rts.find((r) => r.text.content === "bold");
    const italic = rts.find((r) => r.text.content === "italic");
    const strike = rts.find((r) => r.text.content === "strike");
    const code = rts.find((r) => r.text.content === "code");
    expect(bold.annotations.bold).toBe(true);
    expect(italic.annotations.italic).toBe(true);
    expect(strike.annotations.strikethrough).toBe(true);
    expect(code.annotations.code).toBe(true);
  });

  it("merges adjacent runs with the same annotations", () => {
    // Hard break (`  \n`) emits a `\n` text node between two plain text nodes,
    // all three with no annotations — they should collapse to a single run.
    const [b] = parseMarkdownToBlocks("hello  \nworld") as Block[];
    const rts = richText(b);
    expect(rts).toHaveLength(1);
    expect(rts[0].text.content).toBe("hello\nworld");
  });

  it("attaches link URL to text runs", () => {
    const [b] = parseMarkdownToBlocks("[hello](https://example.com)") as Block[];
    const rt = richText(b)[0];
    expect(rt.text.link.url).toBe("https://example.com");
    expect(rt.text.content).toBe("hello");
  });

  it("parses a standalone image as a block with caption from alt", () => {
    const [b] = parseMarkdownToBlocks(
      "![alt text](https://example.com/x.png)"
    ) as Block[];
    expect(b.type).toBe("image");
    expect(b.image.external.url).toBe("https://example.com/x.png");
    expect(b.image.caption[0].text.content).toBe("alt text");
  });
});

describe("parseMarkdownToBlocks — GFM tables", () => {
  it("turns a table into a table block whose children are table_row blocks", () => {
    const md = "| Name | Qty |\n|---|---|\n| Apple | **3** |\n| Pear | 5 |";
    const [table] = parseMarkdownToBlocks(md) as Block[];
    expect(table.type).toBe("table");
    expect(table.table.table_width).toBe(2);
    expect(table.table.has_column_header).toBe(true);
    expect(table.table.has_row_header).toBe(false);
    const rows = table.table.children;
    expect(rows.map((r: Block) => r.type)).toEqual(["table_row", "table_row", "table_row"]);
    expect(rows[0].table_row.cells[0][0].text.content).toBe("Name");
    expect(rows[1].table_row.cells[0][0].text.content).toBe("Apple");
    expect(rows[1].table_row.cells[1][0].text.content).toBe("3");
    expect(rows[1].table_row.cells[1][0].annotations.bold).toBe(true);
    expect(rows[2].table_row.cells[1][0].text.content).toBe("5");
  });

  it("pads short rows to the table width so Notion accepts them", () => {
    const md = "| A | B | C |\n|---|---|---|\n| 1 |";
    const [table] = parseMarkdownToBlocks(md) as Block[];
    expect(table.table.table_width).toBe(3);
    const cells = table.table.children[1].table_row.cells;
    expect(cells).toHaveLength(3);
    expect(cells[1]).toEqual([]);
    expect(cells[2]).toEqual([]);
  });

  it("keeps a table between other blocks", () => {
    const md = "Intro\n\n| A |\n|---|\n| 1 |\n\nOutro";
    const blocks = parseMarkdownToBlocks(md) as Block[];
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "table", "paragraph"]);
  });
});

describe("parseMarkdownToBlocks — placeholders and reference links", () => {
  const parse = (md: string) => parseMarkdownToBlocks(md) as Block[];
  const plain = (runs: any[]): string => runs.map((r) => r.text.content).join("");
  const url = "https://example.com/setup";

  it.each([
    "Send Authorization: Bearer <token> with every call.",
    "The method returns List<String>, not String.",
    "Run git commit -m <title> in <file name>.",
  ])("keeps angle brackets the author typed: %s", (md) => {
    expect(plain(richText(parse(md)[0]))).toBe(md);
  });

  it("keeps them in headings, lists, to-dos, quotes, table cells and bold text", () => {
    const blocks = parse("# Set <a-b>\n\n- Set <a-b>\n- [ ] Set <a-b>\n\n> Set <a-b>\n\n**Set <a-b>**");
    expect(blocks.map((b) => plain(richText(b)))).toEqual(Array(5).fill("Set <a-b>"));
    expect(richText(blocks[4])).toEqual([
      { type: "text", text: { content: "Set <a-b>" }, annotations: { bold: true } },
    ]);
    const [table] = parse("| Header |\n|---|\n| Set <a-b> |");
    expect(plain(table.table.children[1].table_row.cells[0])).toBe("Set <a-b>");
  });

  it.each([
    ["a <!-- note -->b", "a b"],
    ["a <b>bold</b> word", "a bold word"],
    ['a <span color="red">red</span> word', "a red word"],
    ['a <img src="x.png">b', "a b"],
    ["a <mention-date/>b", "a b"],
    ["a<br>\nb", "a\nb"],
    ["<toggle>Title\n\nBody\n\n</toggle>", "Title"],
  ])("still leaves out comments and HTML tags: %s", (md, text) => {
    expect(plain(richText(parse(md)[0]))).toBe(text);
  });

  it.each(["[the guide][1]", "[the guide][]", "[the guide]"])("resolves the reference link %s", (link) => {
    const blocks = parse(`Read ${link} first.\n\n[1]: ${url}\n[The Guide]: ${url}`);
    expect(blocks).toEqual(parse(`Read [the guide](${url}) first.`));
  });

  it.each(["./docs/setup.md", "#setup", "mailto:a@example.com", `${url}/${"a".repeat(2000)}`])(
    "keeps only the text of a reference to something other than a web url (%#)",
    (target) => {
      expect(richText(parse(`Read [the guide][1].\n\n[1]: ${target}`)[0])).toEqual([
        { type: "text", text: { content: "Read the guide." } },
      ]);
    }
  );

  it("does not start sending a relative link that had no text before", () => {
    expect(richText(parse("[<token>](./token.md)")[0])).toEqual([]);
  });
});

// Notion rejects a text object whose content is over 2000 characters.
describe("parseMarkdownToBlocks — Notion text size limit", () => {
  const contents = (block: Block): string[] => richText(block).map((r) => r.text.content);

  it("splits a long paragraph into text objects of at most 2000 characters", () => {
    const text = "a".repeat(2000) + "b".repeat(2000) + "c".repeat(5);
    const [b] = parseMarkdownToBlocks(text) as Block[];
    const parts = contents(b);
    expect(parts.map((p) => p.length)).toEqual([2000, 2000, 5]);
    expect(parts.join("")).toBe(text);
  });

  it("splits a long code block and keeps its text intact", () => {
    const code = Array.from({ length: 400 }, (_, i) => `line ${i}`).join("\n");
    expect(code.length).toBeGreaterThan(2000);
    const [b] = parseMarkdownToBlocks("```ts\n" + code + "\n```") as Block[];
    expect(b.type).toBe("code");
    expect(b.code.language).toBe("typescript");
    const parts = contents(b);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 2000)).toBe(true);
    expect(parts.join("")).toBe(code);
  });

  it("keeps the annotations and link on every piece", () => {
    const long = "x".repeat(2500);
    const [b] = parseMarkdownToBlocks(`**[${long}](https://example.com)**`) as Block[];
    const rt = richText(b);
    expect(rt.length).toBe(2);
    for (const r of rt) {
      expect(r.annotations).toEqual({ bold: true });
      expect(r.text.link).toEqual({ url: "https://example.com" });
    }
    expect(rt.map((r) => r.text.content).join("")).toBe(long);
  });

  it("does not cut a surrogate pair in two", () => {
    const text = "a".repeat(1999) + "\u{1F600}" + "b";
    const [b] = parseMarkdownToBlocks(text) as Block[];
    const parts = contents(b);
    expect(parts.every((p) => p.length <= 2000)).toBe(true);
    expect(parts.join("")).toBe(text);
    expect(parts[0]).toBe("a".repeat(1999));
  });

  it("leaves text of exactly 2000 characters as one object", () => {
    const [b] = parseMarkdownToBlocks("z".repeat(2000)) as Block[];
    expect(contents(b)).toEqual(["z".repeat(2000)]);
  });
});

describe("parseMarkdownToBlocks — <br>", () => {
  const content = (md: string) => richText((parseMarkdownToBlocks(md) as Block[])[0]).map((r) => r.text.content).join("");

  it("turns <br> into a newline", () => {
    for (const br of ["<br>", "<br/>", "<br />", "<BR>"]) {
      expect(content(`one${br}two`)).toBe("one\ntwo");
    }
    expect(content("**one<br>two**")).toBe("one\ntwo");
  });

  it("turns <br> in a table cell into a newline", () => {
    const [table] = parseMarkdownToBlocks("| h |\n|---|\n| one<br>two |") as Block[];
    expect(table.table.children[1].table_row.cells[0][0].text.content).toBe("one\ntwo");
  });

  it("does not double a newline written next to <br>", () => {
    expect(content("a<br>\nb")).toBe("a\nb");
    expect(content("a\n<br>b")).toBe("a\nb");
    expect(content("a<br>\n<br>b")).toBe("a\n\nb");
  });
});

describe("parseMarkdownToBlocks — images where Notion holds only text", () => {
  const url = "https://x.io/i.png";
  const runs = (rts: any[]) => rts.map((r) => [r.text.content, r.text.link?.url]);

  it("keeps an image in a heading as a link", () => {
    const [h] = parseMarkdownToBlocks(`# A ![logo](${url}) B`) as Block[];
    expect(runs(richText(h))).toEqual([["A ", undefined], ["logo", url], [" B", undefined]]);
  });

  it("keeps an image in a table cell as a link, named by its url without alt", () => {
    const [table] = parseMarkdownToBlocks(`| ![i](${url}) | ![](${url}) |\n|---|---|`) as Block[];
    const cells = table.table.children[0].table_row.cells;
    expect(cells.map(runs)).toEqual([[["i", url]], [[url, url]]]);
  });

  it("links a linked image to the outer link", () => {
    const [h] = parseMarkdownToBlocks(`# [![badge](${url})](https://x.io/ci)`) as Block[];
    expect(runs(richText(h))).toEqual([["badge", "https://x.io/ci"]]);
  });

  it("does not link to urls Notion refuses", () => {
    const [h] = parseMarkdownToBlocks("# ![rel](./a.png) [![b](./b.png)](#top) ![](data:image/png;base64,AAAA)") as Block[];
    expect(runs(richText(h))).toEqual([["rel b image", undefined]]);
  });
});

describe("parseMarkdownToBlocks — images next to text", () => {
  const url = "https://x.io/i.png";
  const img = `![i](${url})`;
  // A block as "type:text", images as "image:url", children in brackets.
  const shape = (blocks: any[]): string[] =>
    blocks.map((b) => {
      const body = b[b.type];
      const own = b.type === "image" ? body.external.url : (body.rich_text ?? []).map((r: any) => r.text.content).join("");
      return `${b.type}:${own}${body.children ? `[${shape(body.children)}]` : ""}`;
    });
  const parse = (md: string) => shape(parseMarkdownToBlocks(md));

  it("keeps every image of a paragraph", () => {
    expect(parse("![a](https://x.io/1.png)\n![b](https://x.io/2.png)")).toEqual([
      "image:https://x.io/1.png",
      "image:https://x.io/2.png",
    ]);
  });

  it("keeps the order of text and images", () => {
    expect(parse(`See ${img} below`)).toEqual(["paragraph:See", `image:${url}`, "paragraph:below"]);
    expect(parse(`${img}<br>after`)).toEqual([`image:${url}`, "paragraph:after"]);
  });

  it("keeps formatting on both sides of an image", () => {
    const blocks = parseMarkdownToBlocks(`**x ${img} y**`) as Block[];
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "image", "paragraph"]);
    expect(richText(blocks[0])[0].annotations.bold).toBe(true);
    expect(richText(blocks[2])[0].annotations.bold).toBe(true);
  });

  it("puts the link of a linked image in its caption", () => {
    for (const [md, text] of [[`[![b](${url})](https://x.io/ci)`, "b"], [`[![](${url})](https://x.io/ci)`, "https://x.io/ci"]]) {
      const blocks = parseMarkdownToBlocks(md) as Block[];
      expect(shape(blocks)).toEqual([`image:${url}`]);
      expect(blocks[0].image.caption[0].text).toEqual({ content: text, link: { url: "https://x.io/ci" } });
    }
  });

  it("keeps the link on the text of a link that holds an image", () => {
    const blocks = parseMarkdownToBlocks(`[see ${img} here](https://x.io/ci)`) as Block[];
    expect(shape(blocks)).toEqual(["paragraph:see", `image:${url}`, "paragraph:here"]);
    expect(richText(blocks[0])[0].text.link.url).toBe("https://x.io/ci");
    expect(richText(blocks[2])[0].text.link.url).toBe("https://x.io/ci");
  });

  it("makes images in list items and to-dos their children", () => {
    expect(parse(`- a ${img} b\n  - c`)).toEqual([`bulleted_list_item:a[image:${url},paragraph:b,bulleted_list_item:c]`]);
    expect(parse(`1. ${img}`)).toEqual([`numbered_list_item:[image:${url}]`]);
    expect(parse(`- [x] done ${img}`)).toEqual([`to_do:done[image:${url}]`]);
  });

  it("keeps images in quotes", () => {
    expect(parse(`> q ${img}`)).toEqual([`quote:q[image:${url}]`]);
    expect(parse(`> ${img} q`)).toEqual([`quote:[image:${url},paragraph:q]`]);
  });

  it("keeps a relative image next to text as its alt text", () => {
    expect(parse("see ![rel](./a.png) here")).toEqual(["paragraph:see rel here"]);
  });
});

describe("parseMarkdownToBlocks — reference images", () => {
  const def = "\n\n[r]: https://x.io/r.png";

  it("turns ![alt][ref] into an image block", () => {
    const [b] = parseMarkdownToBlocks(`![alt][r]${def}`) as Block[];
    expect(b.type).toBe("image");
    expect(b.image.external.url).toBe("https://x.io/r.png");
    expect(b.image.caption[0].text.content).toBe("alt");
  });

  it("keeps the name when the definition is not a web url", () => {
    const [b] = parseMarkdownToBlocks("see ![alt][r]\n\n[r]: ./a.png") as Block[];
    expect(richText(b)[0].text.content).toBe("see alt");
  });
});
