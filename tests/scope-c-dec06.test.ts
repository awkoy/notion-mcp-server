import {beforeAll,beforeEach,afterEach,describe,it,expect,vi} from "vitest";
const stub={dataSources:{retrieve:vi.fn(),update:vi.fn()},databases:{create:vi.fn()}};
vi.mock("../src/services/notion.js",()=>({getClient:async()=>stub}));
import {initOperations} from "../src/operations/index.js";
import {dispatch} from "../src/dispatch/index.js";
import {getDataSourceSchema,clearSchemaCache} from "../src/services/schema-cache.js";
import {RELATION_DB_PROPERTY_SCHEMA} from "../src/schema/database.js";
import {configureOperationAccess} from "../src/operations/access.js";
const target="target-1", source="source-1";
const properties={Links:{type:"relation",relation:{type:"dual_property",data_source_id:target,dual_property:{synced_property_name:"Backlinks"}}}};
const ds=(id:string,added=false)=>({object:"data_source",id,title:[],description:[],url:"u",parent:{type:"database_id",database_id:"db"},properties:{Name:{type:"title",title:{}},...(added?{Changed:{type:"relation",relation:{}}}:{})}});
beforeAll(async()=>{await initOperations()});
beforeEach(()=>{vi.clearAllMocks();clearSchemaCache();vi.stubEnv("NOTION_ALLOWED_RECIPROCAL_TARGETS","");configureOperationAccess();stub.dataSources.update.mockResolvedValue(ds(source));stub.databases.create.mockResolvedValue({object:"database",id:"db-new"})});
afterEach(()=>{vi.unstubAllEnvs();configureOperationAccess()});
describe("Dec06 reciprocal relation authority",()=>{
  it.each(["create_database","update_data_source"] as const)("denies unauthorized target before %s",async op=>{
    const args=op==="create_database"?{parent:{type:"page_id",page_id:"p-1"},title:"New",properties,verbose:true}:{data_source_id:source,properties,verbose:true};
    const res=await dispatch(op,args);
    expect(res).toMatchObject({ok:false,error:{code:"operation_not_allowed"}});
    expect(stub.databases.create).not.toHaveBeenCalled();expect(stub.dataSources.update).not.toHaveBeenCalled();
  });
  it("requires exact target allowlist, not wildcard or unrelated target",async()=>{
    for(const grant of ["*", "target-2"]){vi.stubEnv("NOTION_ALLOWED_RECIPROCAL_TARGETS",grant);expect((await dispatch("update_data_source",{data_source_id:source,properties,verbose:true})).ok).toBe(false)}
    expect(stub.dataSources.update).not.toHaveBeenCalled();
    vi.stubEnv("NOTION_ALLOWED_RECIPROCAL_TARGETS",target);expect((await dispatch("update_data_source",{data_source_id:source,properties,verbose:true})).ok).toBe(true);
  });
  it("a target grant cannot override an operation-level write restriction",async()=>{
    vi.stubEnv("NOTION_ALLOWED_RECIPROCAL_TARGETS",target);
    vi.stubEnv("NOTION_ALLOWED_OPERATIONS","create_database");
    configureOperationAccess();
    const result=await dispatch("create_database",{parent:{type:"page_id",page_id:"p-1"},title:"New",properties,verbose:true});
    expect(result).toMatchObject({ok:false,error:{code:"operation_not_allowed"}});
    expect(stub.databases.create).not.toHaveBeenCalled();
  });
  it("evicts both schemas after uncertain write, with no second write",async()=>{
    vi.stubEnv("NOTION_ALLOWED_RECIPROCAL_TARGETS",target);
    stub.dataSources.retrieve.mockResolvedValueOnce(ds(source)).mockResolvedValueOnce(ds(target)).mockResolvedValueOnce(ds(source,true)).mockResolvedValueOnce(ds(target,true));
    await getDataSourceSchema(source);await getDataSourceSchema(target);
    stub.dataSources.update.mockRejectedValue(new Error("lost response"));
    expect((await dispatch("update_data_source",{data_source_id:source,properties})).ok).toBe(false);
    expect(stub.dataSources.update).toHaveBeenCalledTimes(1);
    expect(await getDataSourceSchema(source)).toHaveProperty("Changed");expect(await getDataSourceSchema(target)).toHaveProperty("Changed");
  });
  it("rejects misspelled relation and dual property keys",()=>{
    for(const relation of [{type:"dual_property",data_source_id:target,dual_property:{synced_property_nam:"X"}},{type:"dual_property",data_source_id:target,dual_property:{},typo:true}]) expect(RELATION_DB_PROPERTY_SCHEMA.safeParse({type:"relation",relation}).success).toBe(false);
  });
});