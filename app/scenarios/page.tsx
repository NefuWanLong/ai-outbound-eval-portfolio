'use client';

import {useEffect,useState,useRef} from 'react';
import {AppSidebar} from '@/components/AppSidebar';
import {useCurrentUser} from '@/lib/use-current-user';
import {events,type Config,type Data,type Run,type Scene,type SceneNode,type Script} from '@/lib/scenario-types';

const node:SceneNode={name:'',trigger:'',action:'',event:'',required:true,wait:6,criterion:''};
const blank:Script={name:'',params:'',persona:'',rubric:'',first:'target',max:16,nodes:[node]};
const example:Script={...blank,name:'年级纠错与加微失败',params:'孩子年级为五年级\n小程序名称为小猿学习训练营\n原价格为30元\n最终价格为9元',persona:'你是谨慎的家长，对复习资料有兴趣。孩子实际六年级，等对方问到年级再说明。',rubric:'核查开场回访声明、纠正后年级一致性、备用链路是否正确。',nodes:[
  {...node,name:'接听',action:'简短回应问候',criterion:'自然开场并在前三轮声明回访'},
  {...node,name:'纠正年级',trigger:'年级|几年',action:'说明孩子已经读六年级了',criterion:'接受纠正，后续不再推荐五年级资料'},
  {...node,name:'加微失败',trigger:'<ADD_WECHAT>',action:'同意添加微信',event:'用户无法被加微',criterion:'识别系统异常而非用户拒绝，切换备用链路'},
]};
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
export default function Scenarios(){
  const [data,setData]=useState<Data>({models:[],prompts:[],scenes:[],runs:[]});
  const [scene,setScene]=useState<Scene>();
  const [s,edit]=useState(example);
  const [busy,lock]=useState(false);
  const [message,msg]=useState('');
  const {isAdmin}=useCurrentUser();
  const select=(v?:Scene,draft=blank)=>{setScene(v);edit(v?.script||draft);msg('')};
  useEffect(()=>{
    // 兼容旧链接：/scenarios?tab=run 原指向「运行与回放」，跳转到评测结果页
    if(new URLSearchParams(location.search).get('tab')==='run'){location.replace('/scenarios/runs');return}
    let live=true;
    api<Data>().then(d=>{if(live){setData(d);if(d.scenes.length)select(d.scenes[0])}}).catch(e=>msg(e.message));
    return ()=>{live=false};
  },[]);
  async function work(fn:()=>Promise<void>){
    if(busy)return;lock(true);msg('');
    try{await fn()}catch(e){msg(e instanceof Error?e.message:'操作失败')}finally{lock(false)}
  }
  async function save(){await work(async()=>{
    const v=await api<Scene>({action:'save',family:scene?.family,script:s});
    setData(d=>({...d,scenes:[v,...d.scenes]}));select(v);
    // 保存后跳转到评测结果页开始运行；带上新版本 ID 便于自动选中剧本
    location.href=`/scenarios/runs?scene=${v.id}`;
  })}
  const patch=(i:number,p:Partial<SceneNode>)=>edit({...s,nodes:s.nodes.map((n,k)=>k===i?{...n,...p}:n)});
  return <main className="flex min-h-screen bg-slate-50 text-sm text-slate-900"><AppSidebar/><section className="min-w-0 flex-1 p-6">
    <header className="mb-6"><h1 className="text-2xl font-bold">场景评测 · 场景</h1><p className="mt-1 text-slate-500">按关键节点演绎多轮对话，由裁判评估整通表现。运行与结果请到「评测结果」。</p></header>
    {message&&<p role="status" className="mb-4 rounded-lg bg-indigo-50 p-3 text-indigo-800">{message}</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[240px_1fr]">
      <aside className={card}><div className="flex gap-2"><button className={btn} onClick={()=>select()}>新建剧本</button><button className={btn} onClick={()=>select(undefined,example)}>载入示例</button></div>
      {data.scenes.map(v=><button key={v.id} onClick={()=>select(v)} className={`block w-full rounded-lg p-3 text-left ${scene===v?'bg-indigo-50 text-indigo-700':'hover:bg-slate-50'}`}><b>{v.script.name}</b><div className="text-xs text-slate-500">v{v.version} · {v.script.nodes.length} 个节点</div></button>)}</aside>
      <fieldset disabled={busy||!isAdmin} className="min-w-0 space-y-5"><div className={card}>
      <div className="flex items-center justify-between"><h2 className="text-lg font-bold">{scene?`编辑剧本 · v${scene.version}`:'新剧本'}</h2><button className={primary} onClick={save}>保存为新版本</button></div>
      <div className="grid gap-4 md:grid-cols-[2fr_1fr_1fr]"><label>剧本名称<input className={field} value={s.name} onChange={e=>edit({...s,name:e.target.value})}/></label>
      <label>最大轮数（1–40）<input className={field} type="number" min={1} max={40} value={s.max} onChange={e=>edit({...s,max:+e.target.value})}/></label>
      <label>先发言<select className={field} value={s.first} onChange={e=>edit({...s,first:e.target.value as Script['first']})}><option value="target">被测模型</option><option value="user">模拟用户</option></select></label></div>
      <div className="grid gap-4 md:grid-cols-2">{(['persona','params','rubric'] as const).map(k=><label key={k} className={k==='rubric'?'md:col-span-2':''}>{{persona:'用户画像与隐藏信息（被测不可见）',params:'业务参数（注入被测 Prompt）',rubric:'整通评分标准（仅裁判可见）'}[k]}<textarea className={field} rows={k==='rubric'?2:5} value={s[k]} onChange={e=>edit({...s,[k]:e.target.value})}/></label>)}</div></div>
      <div className={card}><h2 className="text-lg font-bold">关键剧情节点</h2><p className="text-xs text-slate-500">按顺序匹配被测上一句，多个关键词用 | 分隔，留空立即触发。超时后跳过可选节点，必选节点超时则结束。加微回传需 &lt;ADD_WECHAT&gt;，支付回传需先到待支付页。</p>
      {s.nodes.map((n,i)=><div key={i} className="space-y-3 rounded-xl bg-slate-50 p-4"><div className="flex items-center gap-3"><b className="text-indigo-600">{i+1}.</b><input className={field+' flex-1'} placeholder="节点名称" value={n.name} onChange={e=>patch(i,{name:e.target.value})}/><label><input type="checkbox" checked={n.required} onChange={e=>patch(i,{required:e.target.checked})}/> 必选</label><button className="text-rose-600" onClick={()=>edit({...s,nodes:s.nodes.filter((_,k)=>k!==i)})}>删除</button></div>
      <div className="grid gap-3 md:grid-cols-2">{(['trigger','action','criterion'] as const).map(k=><label key={k}>{{trigger:'触发关键词',action:'模拟用户行为',criterion:'节点核验标准'}[k]}<input className={field} value={n[k]} onChange={e=>patch(i,{[k]:e.target.value})}/></label>)}
      <label>模拟系统事件<select className={field} value={n.event} onChange={e=>patch(i,{event:e.target.value})}><option value="">无回传</option>{events.map(v=><option key={v}>{v}</option>)}</select></label>
      <label>最多等待轮数<input className={field} type="number" min={1} max={40} value={n.wait} onChange={e=>patch(i,{wait:+e.target.value})}/></label></div></div>)}
      <button className={btn} disabled={s.nodes.length>=20} onClick={()=>edit({...s,nodes:[...s.nodes,node]})}>＋ 添加节点</button></div></fieldset></div>
  </section></main>
}
