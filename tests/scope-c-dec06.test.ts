import { describe, it, expect } from "vitest";
import { BLOCK_INPUT_SCHEMA, PARAGRAPH_BLOCK_REQUEST_SCHEMA, CALLOUT_BLOCK_REQUEST_SCHEMA, TAB_BLOCK_REQUEST_SCHEMA, COLUMN_LIST_BLOCK_REQUEST_SCHEMA, EMBED_BLOCK_REQUEST_SCHEMA } from "../src/schema/blocks.js";
import { FILE_UPLOAD_SCHEMA } from "../src/schema/file.js";
import { emitJsonSchema } from "../src/schema/emit.js";
const uploadId = "43833259-72ae-404e-8441-b6577f3159b4";
describe("Dec06 native block contract", () => {
  it.each(["paragraph", "callout"])("rejects malformed active %s children", type => {
    for (const child of [17, null, "text", { unrelated: {} }, { type: "paragraph" }, { type: "paragraph", callout: {} }]) {
      expect(BLOCK_INPUT_SCHEMA.safeParse({type, [type]: {rich_text: [], children: [child]}}).success).toBe(false);
    }
    expect(BLOCK_INPUT_SCHEMA.safeParse({type, [type]: {rich_text: [], children: "bad"}}).success).toBe(false);
    expect(BLOCK_INPUT_SCHEMA.safeParse({type, [type]: {rich_text: [], children: [{type:"divider",divider:{}}]}}).success).toBe(true);
  });
  it("rejects malformed paragraph beneath a legacy wrapper", () => {
    expect(BLOCK_INPUT_SCHEMA.safeParse({type:"toggle",toggle:{rich_text:[],children:[{type:"paragraph",paragraph:{rich_text:[],children:[17]}}]}}).success).toBe(false);
  });
  it("requires a discriminator and actual upload UUID in native requests", () => {
    expect(EMBED_BLOCK_REQUEST_SCHEMA.safeParse({type:"embed",embed:{file_upload:{id:uploadId}}}).success).toBe(false);
    for (const id of ["", " ", "foo", "https://example.com/"+uploadId, {}, []]) {
      expect(EMBED_BLOCK_REQUEST_SCHEMA.safeParse({type:"embed",embed:{type:"file_upload",file_upload:{id}}}).success).toBe(false);
      expect(FILE_UPLOAD_SCHEMA.safeParse({type:"file_upload",file_upload:{id}}).success).toBe(false);
      expect(CALLOUT_BLOCK_REQUEST_SCHEMA.safeParse({type:"callout",callout:{rich_text:[],icon:{type:"file_upload",file_upload:{id}}}}).success).toBe(false);
    }
    expect(EMBED_BLOCK_REQUEST_SCHEMA.safeParse({type:"embed",embed:{type:"file_upload",file_upload:{id:uploadId}}}).success).toBe(true);
    expect(FILE_UPLOAD_SCHEMA.safeParse({type:"file_upload",file_upload:{id:uploadId}}).success).toBe(true);
  });
  it("emits meaningful child structures and resolves every local reference", () => {
    const resolve = (root:any, ref:string) => ref === "#" ? root : ref.slice(2).split("/").reduce((v,k)=>v?.[k.replace(/~1/g,"/").replace(/~0/g,"~")],root);
    for (const schema of [BLOCK_INPUT_SCHEMA,PARAGRAPH_BLOCK_REQUEST_SCHEMA,CALLOUT_BLOCK_REQUEST_SCHEMA,TAB_BLOCK_REQUEST_SCHEMA,COLUMN_LIST_BLOCK_REQUEST_SCHEMA,EMBED_BLOCK_REQUEST_SCHEMA]) {
      const root:any=emitJsonSchema(schema);
      const visit=(node:any)=>{ if (!node || typeof node!=="object") return; if (node.$ref) {const target=resolve(root,node.$ref);expect(target).toBeDefined();expect(target?.$ref).not.toBe(node.$ref);} Object.values(node).forEach(visit); };
      visit(root);
      expect(root.type).toBe("object");
    }
    const broad:any=emitJsonSchema(BLOCK_INPUT_SCHEMA);
    expect(broad.properties.type.type).toBe("string");
    expect(broad.required).toContain("type");
    const tab:any=emitJsonSchema(TAB_BLOCK_REQUEST_SCHEMA);
    const children=tab.properties.tab.properties.children;
    expect(children).toMatchObject({minItems:1,maxItems:100});
    expect(children.items).not.toEqual({});
    const col:any=emitJsonSchema(COLUMN_LIST_BLOCK_REQUEST_SCHEMA);
    expect(col.properties.column_list.properties.children).toMatchObject({minItems:2,maxItems:100});
    expect(JSON.stringify(col)).toContain('"minItems":1');
    const para:any=emitJsonSchema(PARAGRAPH_BLOCK_REQUEST_SCHEMA);
    const items=para.properties.paragraph.properties.children.items;
    expect(items).not.toEqual({});
    const item=items.$ref?resolve(para,items.$ref):items;
    expect(item?.properties?.type?.type).toBe("string");
    const embed:any=emitJsonSchema(EMBED_BLOCK_REQUEST_SCHEMA);
    expect(embed.properties.embed.anyOf.some((v:any)=>v.required?.includes("type") && v.required?.includes("file_upload"))).toBe(true);
  });
  it("requires all or no width ratios and a total of one", () => {
    const build=(...ratios:(number|undefined)[])=>({type:"column_list",column_list:{children:ratios.map(width_ratio=>({type:"column",column:{...(width_ratio===undefined?{}:{width_ratio}),children:[{type:"divider",divider:{}}]}}))}});
    for (const ratios of [[0.2,0.3],[0.5,undefined],[0.7,0.5],[Infinity,0.5],[0.5,0.4998]]) expect(COLUMN_LIST_BLOCK_REQUEST_SCHEMA.safeParse(build(...ratios)).success).toBe(false);
    for (const ratios of [[undefined,undefined],[0.4,0.6],[0.333333,0.666667]]) expect(COLUMN_LIST_BLOCK_REQUEST_SCHEMA.safeParse(build(...ratios)).success).toBe(true);
  });
});