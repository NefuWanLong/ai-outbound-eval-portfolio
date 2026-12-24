'use client';

import {useEffect,useState,useRef} from 'react';
import {AppSidebar} from '@/components/AppSidebar';
import {useCurrentUser} from '@/lib/use-current-user';
import {type Config,type Data,type Run,type Scene} from '@/lib/scenario-types';

const card='space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm';
const field='mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-900 focus:border-indigo-500';
const btn='rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold hover:border-indigo-400 disabled:opacity-40';
const primary='rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-40';
async function api<T,>(body?:object):Promise<T>{
  const res=await fetch('/api/scenarios',body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  const raw=await res.text();
  let data: any;
  try { data=raw?JSON.parse(raw):{} } catch { throw Error(`服务返回了无效响应（HTTP ${res.status}）`) }
  if(!res.ok) throw Error(data.error||'请求失败'); return data;
}
const empty={model:'',prompt:''};
export default function ScenarioRuns(){
  const [data,setData]=useState<Data>({models:[],prompts:[],scenes:[],runs:[]});
  const [scene,setScene]=useState<Scene>();
  const [config,setConfig]=useState<Config>({target:empty,user:empty,judge:empty});
  const [extra,setExtra]=useState({model:[] as string[],prompt:[] as string[]});
  const [repeat,setRepeat]=useState(1);
  const [run,show]=useState<Run>();
  const [busy,lock]=useState(false);
  const [message,msg]=useState('');
  const stop=useRef(false);
  const {isAdmin}=useCurrentUser();
  const choices=(key:'model'|'prompt')=>Array.from(new Set([config.target[key],...extra[key]]));
  const count=choices('model').length*choices('prompt').length*repeat;
  useEffect(()=>{
    let live=true;
    // 兼容旧链接：/scenarios?tab=run 与保存剧本后的 ?scene= 自动选中对应剧本
    const params=new URLSearchParams(location.search);
    const sceneId=params.get('scene');
    api<Data>().then(d=>{if(!live)return;setData(d);
      const target=d.scenes.find(v=>v.id===sceneId)||d.scenes[0];
      if(target)setScene(target);
    }).catch(e=>msg(e.message));
    return ()=>{live=false;stop.current=true};
  },[]);
  async function work(fn:()=>Promise<void>){
    if(busy)return;lock(true);msg('');stop.current=false;
    try{await fn()}catch(e){msg(e instanceof Error?e.message:'操作失败')}finally{lock(false)}
  }
  function record(r:Run){show(r);setData(d=>({...d,runs:[r,...d.runs.filter(x=>x.id!==r.id)]}))}
  async function play(r:Run){
    record(r);
    while(!stop.current && !r.state.report){
      r=await api<Run>({action:'step',id:r.id});record(r);
      if(r.state.error){stop.current=true;break}
    }
  }
  function start(){return work(async()=>{
    if(!scene)throw Error('请先到「场景」页保存剧本');
    if(!config.target.prompt||Object.values(config).some(r=>!r.model))throw Error('请选齐三个模型和被测 Prompt');
    if(count>40)throw Error('每批最多 40 通，请减少组合或重复次数');
    if(count>1&&!window.confirm(`即将串行运行 ${count} 通，最多 ${count*(scene.script.max*2+1)} 次推理步骤。确认开始？`))return;
    let i=0;
    for(const model of choices('model'))for(const prompt of choices('prompt'))for(let j=0;j<repeat;j++){
      if(stop.current)return;
      msg(`第 ${++i} / ${count} 通 · 请保持页面打开`);
      await play(await api<Run>({action:'start',scenario:scene.id,config:{...config,target:{model,prompt}}}));
    }
    msg(stop.current?'运行中断，可继续当前通话':'本批已完成');
  })}
  const lookup=(id:string)=>data.scenes.find(v=>v.id===id);
  const title=(id:string)=>`${lookup(id)?.script.name} · v${lookup(id)?.version}`;
  const label=(r:Run)=>`${r.config.target.model} / ${data.prompts.find(p=>p.id===r.config.target.prompt)?.name||r.config.target.prompt}`;
  const groups=new Map<string,Run[]>();
  for(const r of data.runs){const k=JSON.stringify([r.scenario,r.config]);groups.set(k,[...groups.get(k)||[],r])}
  const report=run?.state.report;
  return <main className="flex min-h-screen bg-slate-50 text-sm text-slate-900"><AppSidebar/><section className="min-w-0 flex-1 p-6">
    <header className="mb-6"><h1 className="text-2xl font-bold">场景评测 · 评测结果</h1><p className="mt-1 text-slate-500">运行多轮演绎、对比各被测模型表现，并回放整通对话。剧本编辑请到「场景」。</p></header>
    {message&&<p role="status" className="mb-4 rounded-lg bg-indigo-50 p-3 text-indigo-800">{message}</p>}
    <div className="grid items-start gap-5 xl:grid-cols-[340px_1fr]"><fieldset disabled={busy||!isAdmin} className={card}>
      <h2 className="font-bold">{scene?title(scene.id):'请先到「场景」页保存剧本'}</h2>
      <label className="block text-xs font-semibold text-slate-500">剧本版本<select className={field} value={scene?.id||''} onChange={e=>setScene(lookup(e.target.value))}>{data.scenes.map(v=><option key={v.id} value={v.id}>{`${v.script.name} · v${v.version}`}</option>)}</select></label>
      {(['target','user','judge'] as const).map(k=><div key={k}><b>{{target:'被测模型',user:'用户模拟',judge:'整通裁判'}[k]}</b>{(['model','prompt'] as const).map(f=><select key={f} value={config[k][f]} className={field} onChange={e=>setConfig({...config,[k]:{...config[k],[f]:e.target.value}})}><option value="">{f==='model'?'选择模型':k==='target'?'选择 Prompt 版本':'使用内置 Prompt'}</option>{(f==='model'?data.models:data.prompts).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>)}</div>)}
      <details><summary className="cursor-pointer">场景评测对比 · 追加模型和 Prompt</summary>{(['model','prompt'] as const).map(k=><div key={k} className="mt-2 max-h-44 overflow-auto"><b>{k==='model'?'模型':'Prompt'}</b>{(k==='model'?data.models:data.prompts).map(x=><label key={x.id} className="block py-1"><input type="checkbox" checked={extra[k].includes(x.id)} onChange={e=>setExtra({...extra,[k]:e.target.checked?[...extra[k],x.id]:extra[k].filter(v=>v!==x.id)})}/> {x.name}</label>)}</div>)}</details>
      <label className="block">每组重复次数<input type="number" className={field} value={repeat} onChange={e=>setRepeat(Math.min(10,Math.max(1,Math.trunc(+e.target.value))))}/></label>
      <button className={primary+' w-full'} onClick={start}>开始评测 · {count} 通</button></fieldset>
    <article className={'min-w-0 '+card}>
      <h2 className="font-bold">场景评测对比</h2>
      <p className="text-xs text-slate-500">最近 200 通中，匹配当前剧本版本、用户模拟和裁判模型及其 Prompt 的记录。均分、通过率和平均轮数仅统计有效演绎。点击序号回放。</p>
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-xs [&_td]:p-2 [&_th]:p-2">
        <thead className="bg-slate-50"><tr>{['被测模型 / Prompt','有效 / 完成','平均分','通过率','有效率','平均轮数','回放'].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{Array.from(groups.entries()).filter(([, [r]])=>r.scenario===scene?.id && (['user','judge'] as const).every(k=>r.config[k].model===config[k].model && r.config[k].prompt===config[k].prompt)).map(([key,rs])=>{
          const done=rs.filter(r=>r.state.report);
          const valid=done.filter(r=>r.state.report?.valid);
          const avg=(value:(r:Run)=>number)=>valid.length?(valid.reduce((sum,r)=>sum+value(r),0)/valid.length).toFixed(1):'—';
          const pct=(n:number,d:number)=>d?`${Math.round(100*n/d)}%`:'—';
          return <tr key={key} className="border-b border-slate-100"><td>{label(rs[0])}</td><td>{valid.length} / {done.length}</td><td className="font-bold text-indigo-600">{avg(r=>r.state.report!.score)}</td><td>{pct(valid.filter(r=>r.state.report?.pass).length,valid.length)}</td><td>{pct(valid.length,done.length)}</td><td>{avg(r=>Math.ceil(r.state.lines.length/2))}</td>
            <td className="max-w-40 whitespace-normal">{rs.map((r,i)=><button key={r.id} disabled={busy} title={new Date(r.created_at).toLocaleString()} className={`p-1 ${run?.id===r.id?'bg-indigo-600 text-white':'text-indigo-600'}`} onClick={()=>show(r)}>#{i+1}{r.state.error?'异常':!r.state.report?'未完成':!r.state.report.valid?'无效':''}</button>)}</td></tr>
        })}</tbody></table><p className="hidden py-4 text-center text-slate-500 [table:has(tbody:empty)+&]:block">暂无匹配记录，请选择用户模拟和裁判配置或开始评测。</p></div>
      <details className="rounded-xl border border-slate-200"><summary className="cursor-pointer px-4 py-3 font-bold">历史统计 · 全部运行记录</summary>
      <div className="border-t border-slate-100 px-4 py-3"><b className="text-xs text-slate-500">最近 200 通 · 按剧本版本和三方配置分组，排除无效演绎</b>{!data.runs.length&&<p>暂无运行记录</p>}{Array.from(groups.entries()).map(([key,rs])=>{
        const valid=rs.filter(r=>r.state.report?.valid);const r=rs[0];
        return <details key={key} className="border-t border-slate-100 py-3"><summary className="cursor-pointer">{title(r.scenario)} · {label(r)} · 通过率 {valid.length?`${Math.round(valid.filter(x=>x.state.report?.pass).length/valid.length*100)}%`:'—'} · 有效 {valid.length}/{rs.length}</summary>
        <p className="my-2 text-slate-500">模拟：{r.config.user.model} · 裁判：{r.config.judge.model}</p>{rs.map(x=><button key={x.id} className="block py-2 text-indigo-600" onClick={()=>{setScene(lookup(x.scenario));show(x);setConfig(x.config)}}>{new Date(x.created_at).toLocaleString()} · {x.state.report?x.state.report.valid?`${x.state.report.score} 分`:'无效演绎':x.state.error?'异常':'未完成'} · 查看回放</button>)}</details>
      })}</div></details>
      {run?<><b>{title(run.scenario)} · {label(run)}</b>
      {busy?<button className={btn} onClick={()=>{stop.current=true;msg('当前步骤后暂停，未开始的组合将取消')}}>暂停</button>:!report&&isAdmin&&<button className={btn} onClick={()=>work(()=>play(run))}>继续本通</button>}
      {run.state.lines.map((l,i)=><div key={i} className={`w-fit max-w-[85%] whitespace-pre-wrap rounded-xl px-4 py-3 ${l.role==='user'?'ml-auto bg-indigo-50':'bg-slate-100'}`}><div className="mb-1 text-xs text-slate-500">第 {Math.floor(i/2)+1} 轮 · {l.role==='user'?'用户':'被测'} {l.node!==undefined&&`· ${lookup(run.scenario)?.script.nodes[l.node].name}`}</div>{l.text}{l.event&&<p className="text-indigo-700">回传：{l.event}</p>}</div>)}
      {run.state.end&&<p>结束原因：{run.state.end}</p>}{run.state.error&&<p className="text-rose-600">{run.state.error}</p>}
      {report&&<div className="space-y-2 rounded-xl bg-slate-50 p-4"><b>{report.valid?`${report.pass?'通过':'未通过'} · ${report.score} 分`:'无效演绎'}</b><p>{report.summary}</p>{report.nodes.map((n,i)=><p key={i}>{lookup(run.scenario)?.script.nodes[i].name}：{n}</p>)}<p>人工核验：{run.review||'待核验'}</p><button className={btn} disabled={busy||!isAdmin} onClick={()=>{const review=window.prompt('核验结论与依据',run.review||'');if(review!==null)void work(async()=>record(await api<Run>({action:'review',id:run.id,review})))}}>记录核验</button></div>}</>:<p className="py-20 text-center text-slate-500">选择三方配置后，逐轮对话将在这里显示。</p>}</article></div>
  </section></main>
}
