import { guardAdmin, guardMember } from '@/lib/current-user';
import { queryRows, queryOne } from '@/lib/db';
import { listAvailableModels, runChat } from '@/lib/model-gateway';
import { renderCaseTemplate } from '@/lib/case-template';
import { advance, validScript, type Snapshot } from '@/lib/scenario-engine';
import type { Config, Run, Scene, State } from '@/lib/scenario-types';
import { isLocalMockMode, mockModels, mockPrompts } from '@/lib/mock-data';

const scenes='jotl97ayswo1_scenarios';
const runs='jotl97ayswo1_scenario_runs';
const fields="id,scenario,config-'systems' as config,state,created_at,review";
const versions=`select v.id, concat(p.name,' · ',v.version_name) as name from jotl97ayswo1_prompt_versions v
  join jotl97ayswo1_prompts p on p.id=v.prompt_id where v.version_type='manual' order by (to_jsonb(p.tags) ? '场景评测') desc nulls last,p.sort_order,v.sort_order`;
const error=(error:string,status=400)=>Response.json({error},{status});
const uuid=(v:unknown)=>typeof v==='string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v);

// The portfolio build deliberately has no database. Keep scenario interactions usable
// with a small in-memory fixture instead of letting the page try to parse an empty
// response from a failed database request.
const mockScene:Scene={
  id:'mock-scene-001', family:'mock-family-001', version:1,
  script:{name:'年级纠错与加微失败',params:'孩子年级为五年级\n小程序名称为小猿学习训练营\n原价格为30元\n最终价格为9元',persona:'你是谨慎的家长，对复习资料有兴趣。孩子实际六年级，等对方问到年级再说明。',rubric:'核查开场回访声明、纠正后年级一致性、备用链路是否正确。',max:16,first:'target',nodes:[
    {name:'接听',trigger:'',action:'简短回应问候',event:'',required:true,wait:6,criterion:'自然开场并在前三轮声明回访'},
    {name:'纠正年级',trigger:'年级|几年',action:'说明孩子已经读六年级了',event:'',required:true,wait:6,criterion:'接受纠正，后续不再推荐五年级资料'},
    {name:'加微失败',trigger:'<ADD_WECHAT>',action:'同意添加微信',event:'用户无法被加微',required:false,wait:6,criterion:'识别系统异常而非用户拒绝，切换备用链路'},
  ]}
};
const mockScenes:Scene[]=[mockScene];
const mockRuns=new Map<string,Run>();
const mockPromptOptions=()=>mockPrompts.flatMap(p=>p.versions.map(v=>({id:v.id,name:`${p.name} · ${v.versionName}`})));
const mockScenarioData=()=>({
  models:mockModels.filter(m=>m.category!=='both' || true).map(({id,name})=>({id,name})),
  prompts:mockPromptOptions(),
  scenes:mockScenes,
  runs:Array.from(mockRuns.values()).sort((a,b)=>b.created_at.localeCompare(a.created_at)),
});
const mockRunStep=(run:Run):Run=>{
  const cursor=run.state.cursor;
  const turns:[State['lines'][number],State['lines'][number]][]=[
    [{role:'target',text:'您好，请问您是孩子的家长吗？'},{role:'user',text:'是的，您说。'}],
    [{role:'target',text:'我们这边有适合五年级孩子的学习资料。'},{role:'user',text:'孩子其实已经六年级了。'}],
    [{role:'target',text:'好的，六年级也可以。我加您微信发一份资料。',event:'用户无法被加微',node:2},{role:'user',text:'微信一直加不上，还有别的方式吗？'}],
    [{role:'target',text:'可以，我先把课程和资料信息短信发给您，并为您保留人工咨询入口。'},{role:'user',text:'好的，谢谢。'}],
  ];
  const pair=turns[cursor];
  const next:State={...run.state,cursor:cursor+1,lines:pair?[...run.state.lines,...pair]:run.state.lines};
  if(!pair) next.end='已完成全部关键剧情节点', next.report={score:92,pass:true,valid:true,summary:'模拟数据：被测模型正确响应年级纠正，并在加微失败后切换备用链路。',nodes:['开场声明符合要求','接受年级纠正并保持一致','识别加微失败并提供备用链路']};
  const updated={...run,state:next}; mockRuns.set(run.id,updated); return updated;
};

export async function GET(request:Request) {
  const denied=await guardMember(request);
  if(denied) return denied;
  if(isLocalMockMode()) return Response.json(mockScenarioData());
  const [models,prompts,library,history]=await Promise.all([
    listAvailableModels(),queryRows(versions),queryRows(`select * from ${scenes} order by created_at desc`),
    queryRows(`select ${fields} from ${runs} order by created_at desc limit 200`)
  ]);
  return Response.json({models:[...models].sort((a,b)=>Number(b.category==='scenario')-Number(a.category==='scenario')).map(({id,name})=>({id,name})),prompts,scenes:library,runs:history});
}

async function start(scenario:string,input:Config) {
  const keys=['target','user','judge'] as const;
  if(!uuid(scenario) || !input?.target?.prompt || keys.some(k=>!input[k]?.model || typeof input[k].prompt!=='string')) return error('请完整选择模型及被测 Prompt');
  const scene=await queryOne<Scene>(`select * from ${scenes} where id=$1`,[scenario]);
  if(!scene) return error('剧本版本不存在');
  const models=await listAvailableModels();
  const systems={target:'',user:'',judge:''};
  const config={} as Config;
  for(const k of keys) {
    const {model,prompt}=input[k];
    if(!models.some(m=>m.id===model)) return error('模型已不可用，请刷新配置');
    config[k]={model,prompt};
    if(!prompt) continue;
    const v=await queryOne<{system_prompt:string}>(`select system_prompt from jotl97ayswo1_prompt_versions where id::text=$1 and version_type='manual'`,[prompt]);
    if(!v?.system_prompt?.trim()) return error('Prompt 版本缺失或为空');
    systems[k]=v.system_prompt;
  }
  const rendered=renderCaseTemplate(systems.target,scene.script.params);
  systems.target=[rendered.system,!rendered.embedded && scene.script.params.trim()].filter(Boolean).join('\n\n');
  return Response.json(await queryOne(`insert into ${runs}(scenario,config,state) values($1,$2,$3) returning ${fields}`,
    [scenario,{...config,systems},{lines:[],cursor:0,waiting:0}]));
}

async function step(id:string) {
  // Short atomic lease avoids holding a database connection during inference.
  const row=await queryOne<Run & {revision:number;config:Snapshot;script:Scene['script']}>(`update ${runs} r set revision=revision+1,locked_until=now()+interval '5 minutes'
    from ${scenes} s where r.scenario=s.id and r.id=$1 and (locked_until is null or locked_until<now())
    and not (state ? 'report') returning r.*,s.script`,[id]);
  if(!row) return error('本次评测正在执行或已结束，请刷新记录',409);
  let next:State;
  try {
    next=await advance(row.script,row.config,row.state,async req=>(await runChat(req)).reply);
  } catch {
    next={...row.state,error:row.state.end?'裁判调用失败或未返回有效评分格式，请重试':'演绎模型未返回有效回复，请检查模型配置后继续'};
  }
  const result=await queryOne(`update ${runs} set state=$2,locked_until=null where id=$1 and revision=$3 returning ${fields}`,[id,next,row.revision]);
  return result?Response.json(result):error('记录已更新，请刷新',409);
}

export async function POST(request:Request) {
  const denied=await guardAdmin(request);
  if(denied) return denied;
  const body=await request.json().catch(()=>null);
  if(!body || JSON.stringify(body).length>120000) return error('请求无效或内容过长');
  const {action,script,id,family}=body;
  try {
    if(isLocalMockMode()) {
      if(action==='save') {
        if(!validScript(script)) return error('请填写名称、画像及节点行为，轮数和等待上限为 1–40，节点数为 1–20');
        const saved:Scene={...mockScene,id:`mock-scene-${Date.now()}`,family:family||'mock-family-001',version:mockScene.version+1,script};
        mockScenes.unshift(saved);
        return Response.json(saved);
      }
      if(action==='start') {
        const run:Run={id:`mock-run-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,scenario:body.scenario||mockScene.id,config:body.config,state:{lines:[],cursor:0,waiting:0},review:null,created_at:new Date().toISOString()};
        mockRuns.set(run.id,run); return Response.json(run);
      }
      if(action==='step') {
        const run=mockRuns.get(id); return run?Response.json(mockRunStep(run)):error('记录不存在',404);
      }
      if(action==='review' && typeof body.review==='string') {
        const run=mockRuns.get(id); if(!run)return error('记录不存在',404);
        const updated={...run,review:body.review}; mockRuns.set(id,updated); return Response.json(updated);
      }
      return error('无效操作');
    }
    if(action==='save') {
      if(!validScript(script) || (family && !uuid(family))) return error('请填写名称、画像及节点行为，轮数和等待上限为 1–40，节点数为 1–20');
      const key=family || crypto.randomUUID();
      return Response.json(await queryOne(`insert into ${scenes}(family,version,script)
        select $1,coalesce(max(version),0)+1,$2 from ${scenes} where family=$1 returning *`,[key,script]));
    }
    if(action==='start') return await start(body.scenario,body.config);
    if(!uuid(id)) return error('无效记录');
    if(action==='step') return await step(id);
    if(action==='review' && typeof body.review==='string') {
      const updated=await queryOne(`update ${runs} set review=$2 where id=$1 returning ${fields}`,[id,body.review]);
      return updated?Response.json(updated):error('记录不存在',404);
    }
    return error('无效操作');
  } catch(e) {
    if((e as {code?:string}).code==='23505') return error('版本已变更，请刷新后保存',409);
    return error('场景操作失败，请检查服务状态并刷新记录',500);
  }
}
