import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const html = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Prompt 调试平台 · AI 工具风预览</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #172033;
      background:
        radial-gradient(circle at 12% 12%, rgba(124, 58, 237, .20), transparent 32%),
        radial-gradient(circle at 88% 8%, rgba(14, 165, 233, .18), transparent 30%),
        linear-gradient(135deg, #f8fbff 0%, #f5f0ff 45%, #eef9ff 100%);
    }
    .shell { max-width: 1320px; margin: 0 auto; padding: 28px; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 16px 18px; border: 1px solid rgba(255,255,255,.7); border-radius: 28px;
      background: rgba(255,255,255,.62); backdrop-filter: blur(18px); box-shadow: 0 20px 60px rgba(47, 61, 105, .10);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo { width: 44px; height: 44px; border-radius: 16px; display: grid; place-items: center; color: white; font-weight: 800; background: linear-gradient(135deg, #7c3aed, #06b6d4); box-shadow: 0 12px 30px rgba(124,58,237,.3); }
    h1 { margin: 0; font-size: 18px; }
    .muted { color: #667085; font-size: 13px; }
    .pill { border: 1px solid rgba(124,58,237,.16); background: rgba(124,58,237,.08); color: #6d28d9; border-radius: 999px; padding: 8px 12px; font-size: 13px; font-weight: 700; }
    .hero { margin: 34px 0 22px; display: grid; grid-template-columns: 1.05fr .95fr; gap: 22px; align-items: stretch; }
    .card {
      border: 1px solid rgba(255,255,255,.72); border-radius: 30px; background: rgba(255,255,255,.68);
      backdrop-filter: blur(20px); box-shadow: 0 24px 70px rgba(47, 61, 105, .12); padding: 24px;
    }
    .headline { font-size: 48px; line-height: 1.02; letter-spacing: -1.8px; margin: 0 0 16px; }
    .grad { background: linear-gradient(135deg, #7c3aed, #0891b2); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .desc { font-size: 16px; line-height: 1.75; color: #475467; margin: 0 0 24px; }
    .actions { display: flex; gap: 12px; flex-wrap: wrap; }
    button { border: 0; border-radius: 16px; padding: 12px 16px; font-weight: 800; cursor: default; }
    .primary { color: white; background: linear-gradient(135deg, #7c3aed, #06b6d4); box-shadow: 0 14px 32px rgba(124,58,237,.24); }
    .secondary { color: #334155; background: rgba(255,255,255,.8); border: 1px solid #e2e8f0; }
    .metrics { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
    .metric { border-radius: 22px; padding: 18px; background: rgba(255,255,255,.72); border: 1px solid rgba(226,232,240,.9); }
    .metric strong { display: block; font-size: 30px; letter-spacing: -1px; margin-top: 8px; }
    .layout { display: grid; grid-template-columns: 420px 1fr; gap: 22px; }
    .section-title { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
    .section-title h2 { margin: 0; font-size: 17px; }
    label { display: block; color: #475467; font-size: 12px; font-weight: 800; margin: 14px 0 7px; }
    .input, .textarea, .select {
      width: 100%; border: 1px solid #e2e8f0; border-radius: 16px; padding: 12px 14px; background: rgba(255,255,255,.78); color: #172033;
      outline: none; font: inherit;
    }
    .textarea { min-height: 168px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.6; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .case { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px; border-radius: 18px; border: 1px solid #e8edf5; background: rgba(255,255,255,.68); margin-top: 10px; }
    .tag { border-radius: 999px; padding: 5px 9px; font-size: 12px; font-weight: 800; }
    .good { color: #047857; background: #d1fae5; }
    .bad { color: #b91c1c; background: #fee2e2; }
    .ready { color: #2563eb; background: #dbeafe; }
    .result-head { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
    .mini { border-radius: 20px; background: rgba(15,23,42,.88); color: white; padding: 16px; }
    .mini span { display:block; color:#bac7dd; font-size:12px; margin-bottom:8px; }
    table { width: 100%; border-collapse: collapse; overflow: hidden; border-radius: 18px; background: rgba(255,255,255,.72); }
    th, td { text-align: left; padding: 13px 14px; border-bottom: 1px solid #eef2f7; font-size: 13px; }
    th { color: #667085; font-size: 12px; background: rgba(248,250,252,.9); }
    .code { margin-top: 16px; border-radius: 22px; padding: 16px; color: #dbeafe; background: #08111f; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; }
    @media (max-width: 980px) { .hero, .layout { grid-template-columns: 1fr; } .headline { font-size: 36px; } .result-head { grid-template-columns: repeat(2, 1fr); } }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand"><div class="logo">AI</div><div><h1>PromptEval Studio</h1><div class="muted">Codex / Claude 的 Prompt 回归测试平台</div></div></div>
      <div class="pill">AI 工具风 · 静态预览接口</div>
    </header>

    <section class="hero">
      <div class="card">
        <h2 class="headline">用 Dataset 驱动的 <span class="grad">Prompt 调试工作台</span></h2>
        <p class="desc">上传 JSON case 与 CSV 标签，选择 Prompt 版本、Provider 和模型，批量评测输出的 goodcase / badcase，并长期保存结果用于版本与模型对比。</p>
        <div class="actions"><button class="primary">运行评测</button><button class="secondary">导入 Dataset</button><button class="secondary">保存 Prompt 版本</button></div>
      </div>
      <div class="card metrics">
        <div class="metric"><span class="muted">准确率</span><strong>86.4%</strong><div class="muted">较 v12 +4.2%</div></div>
        <div class="metric"><span class="muted">可测试 Case</span><strong>118</strong><div class="muted">总 case 135</div></div>
        <div class="metric"><span class="muted">Provider</span><strong>2</strong><div class="muted">Claude / Codex</div></div>
        <div class="metric"><span class="muted">并发</span><strong>3</strong><div class="muted">失败重试 1 次</div></div>
      </div>
    </section>

    <section class="layout">
      <aside class="card">
        <div class="section-title"><h2>运行配置</h2><span class="pill">Workbench</span></div>
        <label>Prompt Version</label><select class="select"><option>v14 board-rules</option><option>v13 zero-count-fix</option><option>v12 baseline</option></select>
        <label>Dataset</label><select class="select"><option>数学课 badcase 评测集 2026-08</option><option>通用课堂回归集</option></select>
        <div class="grid2"><div><label>Provider</label><select class="select"><option>Claude</option><option>Codex</option></select></div><div><label>Model</label><input class="input" value="claude-sonnet-4-5" readonly /></div></div>
        <div class="grid2"><div><label>并发数</label><select class="select"><option>3</option><option>1</option><option>5</option><option>10</option></select></div><div><label>失败重试</label><select class="select"><option>1</option><option>0</option><option>2</option></select></div></div>
        <label>System Prompt</label><textarea class="textarea" readonly>你是一个 prompt 评测器。请根据输入 case 判断模型输出是否为 goodcase 或 badcase。只输出 goodcase 或 badcase。</textarea>
        <div class="case"><div><strong>case_001</strong><div class="muted">计算零的个数错误</div></div><span class="tag bad">badcase</span></div>
        <div class="case"><div><strong>case_010</strong><div class="muted">流程完整，标签正确</div></div><span class="tag good">goodcase</span></div>
      </aside>

      <main class="card">
        <div class="section-title"><h2>运行结果</h2><span class="pill">Prompt v14 × Claude</span></div>
        <div class="result-head">
          <div class="mini"><span>命中</span><strong>102</strong></div>
          <div class="mini"><span>未命中</span><strong>16</strong></div>
          <div class="mini"><span>解析失败</span><strong>2</strong></div>
          <div class="mini"><span>未参与</span><strong>17</strong></div>
        </div>
        <table>
          <thead><tr><th>case_id</th><th>CSV 标签</th><th>模型输出</th><th>结果</th><th>说明</th></tr></thead>
          <tbody>
            <tr><td>case_001</td><td><span class="tag bad">badcase</span></td><td>badcase</td><td>命中</td><td>识别到零的个数错误</td></tr>
            <tr><td>case_010</td><td><span class="tag good">goodcase</span></td><td>goodcase</td><td>命中</td><td>流程与标签一致</td></tr>
            <tr><td>case_017</td><td><span class="tag bad">badcase</span></td><td>goodcase</td><td>未命中</td><td>未识别板书收束问题</td></tr>
          </tbody>
        </table>
        <div class="code">raw_model_output:
"badcase"

compare:
predicted_label = badcase
expected_label = badcase
matched = true</div>
      </main>
    </section>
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
