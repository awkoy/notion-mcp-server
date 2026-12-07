import {beforeAll,beforeEach,describe,it,expect,vi} from "vitest";
const stub={pages:{create:vi.fn(),update:vi.fn()},dataSources:{retrieve:vi.fn()}};
vi.mock("../src/services/notion.js",()=>({getClient:async()=>stub}));
import {initOperations} from "../src/operations/index.js";
import {dispatch} from "../src/dispatch/index.js";
beforeAll(async()=>{await initOperations()});
beforeEach(()=>{vi.clearAllMocks();stub.pages.create.mockResolvedValue({object:"page",id:"p-1",properties:{}});stub.pages.update.mockResolvedValue({object:"page",id:"p-1",properties:{}})});
const base={parent:{type:"page_id",page_id:"root"},title:"Test"};
describe("Dec06 strict page presentation",()=>{
  it.each(["create_page","update_page"] as const)("rejects unsafe cover URLs before %s",async op=>{
    for(const url of ["http://example.com/a.png","file:///tmp/a.png","data:image/png;base64,aaa","https://user:pass@example.com/a.png","not-a-url"]){
      const r=await dispatch(op,{...(op==="create_page"?base:{page_id:"p-1"}),cover:{type:"external",external:{url}}});
      expect(r.ok).toBe(false);
    }
    expect(stub.pages.create).not.toHaveBeenCalled();expect(stub.pages.update).not.toHaveBeenCalled();
  });
  it.each(["create_page","update_page"] as const)("rejects silent nested key loss before %s",async op=>{
    for(const fields of [{icon:{type:"icon",icon:{name:"gavel",colour:"blue"}}},{icon:{type:"external",external:{url:"https://example.com/a",uri:"typo"}}},{icon:{type:"file_upload",file_upload:{id:"43833259-72ae-404e-8441-b6577f3159b4",extra:1}}},{template:{type:"default",templateId:"wrong"}},{notifications:{mode:"silent",typo:true}},{cover:{type:"external",external:{url:"https://example.com/a",uri:"typo"}}}]){
      const r=await dispatch(op,{...(op==="create_page"?base:{page_id:"p-1"}),...fields});
      expect(r.ok).toBe(false);
    }
    expect(stub.pages.create).not.toHaveBeenCalled();expect(stub.pages.update).not.toHaveBeenCalled();
  });
  it("rejects unknown nested after_block fields",async()=>{
    expect((await dispatch("create_page",{...base,position:{type:"after_block",after_block:{id:"b-1",block_id:"b-2"}}})).ok).toBe(false);
    expect(stub.pages.create).not.toHaveBeenCalled();
  });
  it("preserves valid HTTPS cover and recognized custom emoji metadata normalization",async()=>{
    const r=await dispatch("update_page",{page_id:"p-1",cover:{type:"external",external:{url:"https://example.com/a.png"}},icon:{type:"custom_emoji",custom_emoji:{id:"ce-1",name:"Case",url:"https://example.com/e.png"}}});
    expect(r.ok).toBe(true);expect(stub.pages.update).toHaveBeenCalledWith(expect.objectContaining({cover:{type:"external",external:{url:"https://example.com/a.png"}},icon:{type:"custom_emoji",custom_emoji:{id:"ce-1"}}}));
  });
  it("rejects invalid uploaded cover IDs",async()=>{
    for(const id of [""," ","https://example.com/file","not-uuid"]) expect((await dispatch("update_page",{page_id:"p-1",cover:{type:"file_upload",file_upload:{id}}})).ok).toBe(false);
    expect(stub.pages.update).not.toHaveBeenCalled();
  });
});