import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const html = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PromptEval · 专业后台风预览</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; background: #f1f5f9; }
    .app { display: grid; grid-template-columns: 260px 1fr; min-height: 100vh; }
    .side { background: #020617; color: #cbd5e1; padding: 22px 16px; border-right: 1px solid #1e293b; }
    .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 30px; padding: 0 8px; }
    .logo { width: 40px; height: 40px; display: grid; place-items: center; border-radius: 12px; background: #2563eb; color: white; font-weight: 900; }
    .brand strong { display: block; color: white; font-size: 15px; }
    .brand span { display: block; color: #64748b; font-size: 12px; margin-top: 2px; }
    .nav { display: grid; gap: 6px; }
    .nav a { color: #94a3b8; text-decoration: none; padding: 11px 12px; border-radius: 12px; font-weight: 700; font-size: 14px; display: flex; justify-content: space-between; }
    .nav a.active { background: #2563eb; color: white; }
    .status { margin-top: 26px; border: 1px solid #1e293b; background: rgba(15,23,42,.76); border-radius: 16px; padding: 14px; font-size: 12px; }
    .status h3 { margin: 0 0 10px; color: white; font-size: 14px; }
    .status div { display: flex; justify-content: space-between; margin-top: 8px; color: #94a3b8; }
    .ok { color: #34d399; font-weight: 800; }
    .main { min-width: 0; }
    .top { background: white; border-bottom: 1px solid #e2e8f0; padding: 18px 28px; display: flex; justify-content: space-between; gap: 18px; align-items: center; }
    .eyebrow { color: #1d4ed8; font-size: 12px; font-weight: 900; text-transform: uppercase; letter-spacing: .08em; }
    h1 { margin: 4px 0 0; font-size: 25px; letter-spacing: -.02em; }
    .muted { color: #64748b; font-size: 13px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    button { border: 0; border-radius: 11px; padding: 10px 14px; font-weight: 800; }
    .primary { background: #2563eb; color: white; }
    .secondary { background: white; color: #334155; border: 1px solid #cbd5e1; }
    .content { padding: 22px 28px; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 18px; }
    .card { background: white; border: 1px solid #e2e8f0; border-radius: 18px; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
    .stat { padding: 16px; }
    .stat label { color: #64748b; font-size: 12px; font-weight: 900; text-transform: uppercase; }
    .stat strong { display: block; margin-top: 8px; font-size: 30px; letter-spacing: -.04em; }
    .stat span { display: block; margin-top: 2px; color: #64748b; font-size: 12px; }
    .grid { display: grid; grid-template-columns: 390px 1fr; gap: 18px; }
    .panel { padding: 16px; }
    .panel h2 { margin: 0; font-size: 16px; }
    .panel p { margin: 4px 0 0; color: #64748b; font-size: 12px; }
    .field { margin-top: 14px; }
    .field label { display: block; color: #475569; font-size: 12px; font-weight: 900; margin-bottom: 6px; }
    .input, .select, textarea { width: 100%; border: 1px solid #cbd5e1; background: white; border-radius: 11px; padding: 10px 12px; color: #0f172a; font: inherit; }
    textarea { min-height: 145px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.6; background: #f8fafc; }
    .case { border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 12px; padding: 11px; margin-top: 10px; }
    .case-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .tag { border-radius: 999px; padding: 5px 9px; font-size: 12px; font-weight: 900; }
    .bad { color: #be123c; background: #ffe4e6; }
    .good { color: #047857; background: #d1fae5; }
    .ready { color: #1d4ed8; background: #dbeafe; }
    .right { display: grid; gap: 18px; }
    .split { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { color: #64748b; text-align: left; background: #f8fafc; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 12px 14px; }
    .code { border-radius: 14px; padding: 14px; color: #dbeafe; background: #020617; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; min-height: 128px; }
    @media (max-width: 1080px) { .app { grid-template-columns: 1fr; } .side { display: none; } .grid, .split { grid-template-columns: 1fr; } .stats { grid-template-columns: repeat(2, 1fr); } .top { align-items: flex-start; flex-direction: column; } }
  </style>
</head>
<body>
  <div class="app">
    <aside class="side">
      <div class="brand"><div class="logo">PE</div><div><strong>PromptEval</strong><span>Regression Console</span></div></div>
      <nav class="nav"><a class="active" href="#">评测工作台 <span>●</span></a><a href="#">Prompt 管理</a><a href="#">Dataset 管理</a><a href="#">对比报告</a></nav>
      <div class="status"><h3>能力状态</h3><div><span>登录认证</span><b class="ok">已接入</b></div><div><span>权限控制</span><b class="ok">已接入</b></div><div><span>Model API</span><b class="ok">已接入</b></div></div>
    </aside>
    <main class="main">
      <header class="top"><div><div class="eyebrow">Prompt 回归评测平台</div><h1>评测工作台</h1><div class="muted">systemprompt + 完整 JSON case → goodcase / badcase → 对比 CSV case_category。</div></div><div class="actions"><button class="primary">运行当前 Case</button><button class="secondary">对比报告</button><button class="secondary">运行设置</button></div></header>
      <section class="content">
        <div class="stats"><div class="card stat"><label>准确率</label><strong>86.4%</strong><span>+6.8% vs v12</span></div><div class="card stat"><label>可测试 Case</label><strong>118</strong><span>总计 130</span></div><div class="card stat"><label>未参与</label><strong>12</strong><span>缺标签 8 / 缺 JSON 4</span></div><div class="card stat"><label>运行配置</label><strong>3×</strong><span>重试 1 次</span></div></div>
        <div class="grid">
          <aside class="card panel"><h2>运行配置</h2><p>Prompt、Dataset、Provider 与模型配置</p><div class="field"><label>Prompt</label><select class="select"><option>教学 badcase 判定器</option></select></div><div class="field"><label>Dataset</label><select class="select"><option>数学课回归集 2026-08</option></select></div><div class="field"><label>Provider</label><select class="select"><option>Claude</option><option>Codex</option></select></div><div class="field"><label>Model</label><input class="input" value="claude-sonnet-4-6" readonly /></div><div class="case"><div class="case-top"><b>case_001</b><span class="tag bad">badcase</span></div><p>模型把 4600000 描述为有 6 个 0</p></div><div class="case"><div class="case-top"><b>case_010</b><span class="tag good">goodcase</span></div><p>流程完整，标签正确</p></div></aside>
          <section class="right"><div class="split"><div class="card panel"><h2>待测 systemprompt</h2><textarea readonly>你是一个 prompt 评测器。请阅读用户提供的完整 case JSON，判断 output_messages 是否符合教学规则。只输出 goodcase 或 badcase。</textarea></div><div class="card panel"><h2>完整 case JSON</h2><textarea readonly>{\n  "case_id": "case_001",\n  "input_messages": [...],\n  "output_messages": [...]\n}</textarea></div></div><div class="card panel"><h2>单次运行结果</h2><table><thead><tr><th>Provider</th><th>期望</th><th>解析标签</th><th>结果</th><th>耗时</th></tr></thead><tbody><tr><td>claude</td><td>badcase</td><td>badcase</td><td><span class="tag good">命中</span></td><td>1432ms</td></tr></tbody></table></div><div class="split"><div class="card panel"><h2>双维度对比矩阵</h2><table><thead><tr><th>Version</th><th>Claude</th><th>Codex</th></tr></thead><tbody><tr><td>v12 baseline</td><td>82.0%</td><td>76.5%</td></tr><tr><td>v13 zero-count-fix</td><td>86.4%</td><td>81.2%</td></tr><tr><td>v14 board-rules</td><td>89.1%</td><td>84.8%</td></tr></tbody></table></div><div class="card panel"><h2>原始模型输出</h2><div class="code">raw_model_output:\n"badcase"\n\npredicted_label = badcase\nexpected_label = badcase\nmatched = true</div></div></div></section>
        </div>
      </section>
    </main>
  </div>
</body>
</html>`;

export async function GET() {
  return new NextResponse(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}
