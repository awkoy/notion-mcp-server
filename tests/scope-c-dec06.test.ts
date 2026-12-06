import {beforeAll,describe,it,expect,vi} from "vitest";
const make=()=>({dataSources:{retrieve:vi.fn()},views:{retrieve:vi.fn(),create:vi.fn()}});
let active=make();
vi.mock("../src/services/notion.js",()=>({getClient:async()=>active}));
import {initOperations} from "../src/operations/index.js";
import {dispatch} from "../src/dispatch/index.js";
import {bindClientAuthorization,clientAuthorizationPartition} from "../src/services/client-partition.js";
beforeAll(async()=>{await initOperations()});
const req={view_id:"dash-scope",data_source_id:"ds-a",name:"Widget",type:"table"};
const empty={object:"view",id:"dash-scope",type:"dashboard",configuration:{rows:[]}};
describe("Dec06 widget partition",()=>{
  it("does not share a pending ID across authenticated clients; retains A hold on return",async()=>{
    const a=make(),b=make();
    active=a;a.views.retrieve.mockResolvedValue(empty);a.views.create.mockResolvedValue({id:"widget-a",name:"Widget",type:"table"});
    expect(await dispatch("ensure_dashboard_widget",req)).toMatchObject({ok:true,data:{verified:false}});
    active=b;b.views.retrieve.mockResolvedValue(empty);b.views.create.mockResolvedValue({id:"widget-b",name:"Widget",type:"table"});
    expect(await dispatch("ensure_dashboard_widget",{...req,data_source_id:"ds-b"})).toMatchObject({ok:true,data:{verified:false}});
    expect(b.views.create).toHaveBeenCalledTimes(1);
    active=a;
    expect(await dispatch("ensure_dashboard_widget",req)).toMatchObject({ok:false,error:{code:"dashboard_widget_verification_pending"}});
    expect(a.views.create).toHaveBeenCalledTimes(1);
    const foreign=await dispatch("ensure_dashboard_widget",{...req,data_source_id:"ds-c"});
    expect(foreign).toMatchObject({ok:false,error:{code:"dashboard_widget_verification_pending"}});
    expect(JSON.stringify(foreign)).not.toContain("widget-a");
    expect(a.views.create).toHaveBeenCalledTimes(1);
  });
  it("retains an uncertain creation across client replacement with the same authorization",async()=>{
    const first=make(),second=make(),unrelated=make();
    bindClientAuthorization(first,"synthetic-auth-a");
    bindClientAuthorization(second,"synthetic-auth-a");
    bindClientAuthorization(unrelated,"synthetic-auth-b");
    expect(clientAuthorizationPartition(first)).toBe(clientAuthorizationPartition(second));
    expect(clientAuthorizationPartition(first)).not.toBe(clientAuthorizationPartition(unrelated));
    expect(String(clientAuthorizationPartition(first))).not.toContain("synthetic-auth-a");
    const input={...req,view_id:"dash-rebound",name:"Rebound"};
    active=first;
    first.views.retrieve.mockResolvedValue({...empty,id:input.view_id});
    first.views.create.mockResolvedValue({id:"uncertain-rebound",name:input.name,type:"table"});
    expect(await dispatch("ensure_dashboard_widget",input)).toMatchObject({ok:true,data:{verified:false}});
    active=second;
    second.views.retrieve.mockResolvedValue({...empty,id:input.view_id});
    expect(await dispatch("ensure_dashboard_widget",input)).toMatchObject({ok:false,error:{code:"dashboard_widget_verification_pending"}});
    expect(second.views.create).not.toHaveBeenCalled();
  });
  it("treats explicit configuration array order, size, duplicates and extra elements as material drift",async()=>{
    active=make();const dash="dash-arrays";const line1={value:10,label:"Target",color:"green",dash_style:"dash"},line2={value:20,label:"Second",color:"red",dash_style:"solid"};
    active.dataSources.retrieve.mockResolvedValue({id:"ds-a",properties:{Name:{id:"name-id",type:"title"}}});
    const request={...req,view_id:dash,name:"Chart",type:"chart",configuration:{type:"chart",chart_type:"column",reference_lines:[line1,line2]}};
    for(const lines of [[line1,line2],[line2,line1],[line1],[line1,line2,line2],[line1,line2,{value:30,label:"Other"}]]){
      active.views.retrieve.mockImplementation(async({view_id})=>view_id===dash?{...empty,id:dash,configuration:{rows:[{widgets:[{view_id:"chart"}]}]}}:{id:"chart",name:"Chart",type:"chart",data_source_id:"ds-a",filter:null,configuration:{type:"chart",chart_type:"column",reference_lines:lines.map((line,i)=>({...line,id:"server-"+i}))}});
      const res=await dispatch("ensure_dashboard_widget",request);
      if(lines.length===2&&lines[0]===line1)expect(res).toMatchObject({ok:true,data:{action:"existing"}});
      else expect(res).toMatchObject({ok:false,error:{code:"dashboard_widget_conflict"}});
    }
    expect(active.views.create).not.toHaveBeenCalled();
  });
});