'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bug, Loader2, MessageCircleQuestion, Play, Send, Timer } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';

type Provider = 'claude' | 'codex';
type ModelOption = { id: string; name: string; vendor: string; note: string };
type ReasoningEffort = 'default' | 'minimal' | 'low' | 'medium' | 'high';

const MODEL_CATALOG: Record<Provider, ModelOption[]> = {
  codex: [
    { id: 'openai-gpt-5.6-luna', name: 'GPT 5.6 Luna', vendor: 'OpenAI', note: '最新 5.6 系列' },
    { id: 'openai-gpt-5.6-sol', name: 'GPT 5.6 Sol', vendor: 'OpenAI', note: '最新 5.6 系列' },
    { id: 'openai-gpt-5.6-terra', name: 'GPT 5.6 Terra', vendor: 'OpenAI', note: '最新 5.6 系列' },
    { id: 'openai-gpt-5.5', name: 'GPT 5.5', vendor: 'OpenAI', note: '稳定默认' },
    { id: 'openai-gpt-5.4', name: 'GPT 5.4', vendor: 'OpenAI', note: '稳定主力模型' },
    { id: 'openai-gpt-5.4-mini', name: 'GPT 5.4 Mini', vendor: 'OpenAI', note: '更快、更省成本' },
    { id: 'openai-gpt-5.3-codex-spark', name: 'Codex Spark', vendor: 'OpenAI', note: '代码/Agent 场景' },
    { id: 'azure-openai-gpt-5.5', name: 'GPT 5.5', vendor: 'Azure OpenAI', note: 'Azure 通道' },
    { id: 'azure-openai-gpt-5.4', name: 'GPT 5.4', vendor: 'Azure OpenAI', note: 'Azure 稳定模型' },
    { id: 'azure-openai-gpt-5.4-mini', name: 'GPT 5.4 Mini', vendor: 'Azure OpenAI', note: 'Azure 低成本' },
    { id: 'azure-openai-gpt-5.3-codex', name: 'Codex', vendor: 'Azure OpenAI', note: 'Codex 专用' },
    { id: 'azure-openai-gpt-5.2', name: 'GPT 5.2', vendor: 'Azure OpenAI', note: '兼容旧版本' },
  ],
  claude: [
    { id: 'anthropic-claude-opus-5', name: 'Claude Opus 5', vendor: 'Anthropic', note: '默认，高质量评测' },
    { id: 'anthropic-claude-sonnet-5', name: 'Claude Sonnet 5', vendor: 'Anthropic', note: '推理/文本平衡' },
    { id: 'anthropic-claude-sonnet-4.6', name: 'Claude Sonnet 4.6', vendor: 'Anthropic', note: '稳定主力模型' },
    { id: 'anthropic-claude-opus-4.8', name: 'Claude Opus 4.8', vendor: 'Anthropic', note: '复杂判断' },
    { id: 'anthropic-claude-opus-4.7', name: 'Claude Opus 4.7', vendor: 'Anthropic', note: '复杂判断' },
    { id: 'anthropic-claude-opus-4.6', name: 'Claude Opus 4.6', vendor: 'Anthropic', note: '复杂判断' },
    { id: 'anthropic-claude-haiku-4.5', name: 'Claude Haiku 4.5', vendor: 'Anthropic', note: '快速低成本' },
    { id: 'anthropic-claude-sonnet-4.6-ark', name: 'Sonnet 4.6 Ark', vendor: 'Volc Ark', note: '火山通道' },
    { id: 'anthropic-claude-haiku-4.5-ark', name: 'Haiku 4.5 Ark', vendor: 'Volc Ark', note: '火山低成本' },
    { id: 'bedrock-anthropic-claude-sonnet-4-6', name: 'Sonnet 4.6', vendor: 'AWS Bedrock', note: 'Bedrock 通道' },
    { id: 'bedrock-anthropic-claude-opus-4-8', name: 'Opus 4.8', vendor: 'AWS Bedrock', note: 'Bedrock 高质量' },
    { id: 'bedrock-anthropic-claude-opus-4-7', name: 'Opus 4.7', vendor: 'AWS Bedrock', note: 'Bedrock 高质量' },
    { id: 'bedrock-anthropic-claude-opus-4-6', name: 'Opus 4.6', vendor: 'AWS Bedrock', note: 'Bedrock 高质量' },
    { id: 'bedrock-anthropic-claude-haiku-4-5', name: 'Haiku 4.5', vendor: 'AWS Bedrock', note: 'Bedrock 快速' },
  ],
};

const REASONING_EFFORT_OPTIONS: Array<{ id: ReasoningEffort; label: string; note: string }> = [
  { id: 'default', label: '默认（不指定）', note: '沿用模型网关默认思考程度' },
  { id: 'minimal', label: 'Minimal', note: '几乎不思考，最快最省' },
  { id: 'low', label: 'Low', note: '轻量思考' },
  { id: 'medium', label: 'Medium', note: '平衡（推荐）' },
  { id: 'high', label: 'High', note: '深度思考，最慢最贵' },
];

const defaultSystemPrompt = '你是一个 prompt 评测器。请阅读用户提供的完整 case JSON，判断其中 output_messages 是否符合教学规则。只输出 goodcase 或 badcase。';

const sampleJson = `{
  "input_messages": [
    { "role": "user", "content": "示例输入" }
  ],
  "output_messages": [
    { "role": "assistant", "content": "示例输出" }
  ]
}`;

type DebugResult = {
  provider: Provider;
  model: string;
  rawModelOutput: string;
  predictedLabel: 'goodcase' | 'badcase' | 'unknown';
  latencyMs: number;
};

type ChatTurn = { role: 'user' | 'assistant'; content: string };

const DEBUG_PREFS_KEY = 'prompteval.debug.prefs.v1';

type DebugPrefs = {
  provider?: Provider;
  modelByProvider?: Record<Provider, string>;
  systemPrompt?: string;
  caseJsonText?: string;
  reasoningEffort?: ReasoningEffort;
};

function readDebugPrefs(): DebugPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DEBUG_PREFS_KEY);
    return raw ? (JSON.parse(raw) as DebugPrefs) : {};
  } catch {
    return {};
  }
}

function saveDebugPrefs(prefs: DebugPrefs) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEBUG_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function labelTone(label: string) {
  if (label === 'goodcase') return 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200';
  if (label === 'badcase') return 'bg-rose-50 text-rose-700 ring-1 ring-rose-200';
  return 'bg-slate-100 text-slate-600 ring-1 ring-slate-200';
}

export default function DebugPage() {
  const [provider, setProvider] = useState<Provider>('claude');
  const [modelByProvider, setModelByProvider] = useState<Record<Provider, string>>({
    codex: MODEL_CATALOG.codex[0].id,
    claude: MODEL_CATALOG.claude[0].id,
  });
  const model = modelByProvider[provider];
  const [systemPrompt, setSystemPrompt] = useState(defaultSystemPrompt);
  const [caseJsonText, setCaseJsonText] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('default');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<DebugResult | null>(null);
  const [restored, setRestored] = useState(false);

  // 追问对话：基于刚才的 case 上下文继续提问
  const [followUps, setFollowUps] = useState<ChatTurn[]>([]);
  const [followUpInput, setFollowUpInput] = useState('');
  const [followUpRunning, setFollowUpRunning] = useState(false);
  const [followUpError, setFollowUpError] = useState('');

  // 首次挂载时恢复上次输入，避免切换页面后内容丢失
  useEffect(() => {
    const prefs = readDebugPrefs();
    if (prefs.provider === 'codex' || prefs.provider === 'claude') setProvider(prefs.provider);
    if (prefs.modelByProvider) {
      setModelByProvider((current) => ({
        codex: MODEL_CATALOG.codex.some((m) => m.id === prefs.modelByProvider?.codex)
          ? (prefs.modelByProvider!.codex as string)
          : current.codex,
        claude: MODEL_CATALOG.claude.some((m) => m.id === prefs.modelByProvider?.claude)
          ? (prefs.modelByProvider!.claude as string)
          : current.claude,
      }));
    }
    if (typeof prefs.systemPrompt === 'string') setSystemPrompt(prefs.systemPrompt);
    if (typeof prefs.caseJsonText === 'string') setCaseJsonText(prefs.caseJsonText);
    if (prefs.reasoningEffort) setReasoningEffort(prefs.reasoningEffort);
    setRestored(true);
  }, []);

  // 输入变化时自动持久化到本地
  useEffect(() => {
    if (!restored) return;
    saveDebugPrefs({ provider, modelByProvider, systemPrompt, caseJsonText, reasoningEffort });
  }, [restored, provider, modelByProvider, systemPrompt, caseJsonText, reasoningEffort]);

  const selectedModelMeta = useMemo(
    () => MODEL_CATALOG[provider].find((item) => item.id === model),
    [provider, model]
  );

  function setModel(value: string) {
    setModelByProvider((current) => ({ ...current, [provider]: value }));
  }

  async function runDebug() {
    setError('');
    setResult(null);
    setFollowUps([]);
    setFollowUpError('');

    if (!systemPrompt.trim()) {
      setError('请先填写 System Prompt');
      return;
    }
    if (!caseJsonText.trim()) {
      setError('请先填写要调试的 JSON');
      return;
    }

    let caseJson: unknown;
    try {
      caseJson = JSON.parse(caseJsonText);
    } catch {
      setError('JSON 解析失败，请检查格式是否正确');
      return;
    }
    if (!caseJson || typeof caseJson !== 'object') {
      setError('JSON 必须是一个对象');
      return;
    }

    setRunning(true);
    try {
      const response = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          model,
          systemPrompt,
          caseJson,
          reasoningEffort: reasoningEffort === 'default' ? undefined : reasoningEffort,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '调试运行失败');
      setResult({
        provider: data.provider,
        model: data.model,
        rawModelOutput: data.rawModelOutput ?? '',
        predictedLabel: data.predictedLabel ?? 'unknown',
        latencyMs: Number(data.latencyMs || 0),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '调试运行失败');
    } finally {
      setRunning(false);
    }
  }

  async function askFollowUp() {
    if (!result) return;
    const question = followUpInput.trim();
    if (!question) {
      setFollowUpError('请先输入追问内容');
      return;
    }
    setFollowUpError('');

    // 拼出完整对话历史：首轮的 case JSON + 模型输出，接着历次追问，再加本次问题
    const history: ChatTurn[] = [
      { role: 'user', content: caseJsonText },
      { role: 'assistant', content: result.rawModelOutput },
      ...followUps,
      { role: 'user', content: question },
    ];

    // 先把用户问题上屏，输入框清空
    setFollowUps((prev) => [...prev, { role: 'user', content: question }]);
    setFollowUpInput('');
    setFollowUpRunning(true);
    try {
      const response = await fetch('/api/debug/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: result.provider,
          model: result.model,
          systemPrompt,
          messages: history,
          reasoningEffort: reasoningEffort === 'default' ? undefined : reasoningEffort,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '追问失败');
      setFollowUps((prev) => [...prev, { role: 'assistant', content: data.reply ?? '（空回复）' }]);
    } catch (err) {
      setFollowUpError(err instanceof Error ? err.message : '追问失败');
    } finally {
      setFollowUpRunning(false);
    }
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <AppSidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><Bug className="h-4 w-4" />Single Debug</div>
              <h1 className="text-2xl font-bold tracking-tight">单次调试</h1>
              <p className="mt-1 text-sm text-slate-500">输入 Prompt 和 JSON，选择模型直接查看运行结果，不会记入结果汇总。</p>
            </div>
            <button
              onClick={runDebug}
              disabled={running}
              className="inline-flex items-center gap-2 self-start rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {running ? '运行中…' : '运行调试'}
            </button>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}

          <section className="grid gap-5 xl:grid-cols-2">
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-bold">System Prompt</h2>
                  <span className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-xs font-bold text-slate-500">{systemPrompt.length.toLocaleString()} 字符</span>
                </div>
                <textarea
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  className="h-40 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 outline-none focus:border-blue-500"
                  placeholder="填写用于评测的 System Prompt"
                />
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-bold">Case JSON</h2>
                  <button
                    type="button"
                    onClick={() => setCaseJsonText(sampleJson)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
                  >
                    填入示例
                  </button>
                </div>
                <textarea
                  value={caseJsonText}
                  onChange={(e) => setCaseJsonText(e.target.value)}
                  className="h-72 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 outline-none focus:border-blue-500"
                  placeholder="粘贴要调试的 case JSON"
                  spellCheck={false}
                />
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="mb-3 font-bold">模型配置</h2>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                  {(['codex', 'claude'] as Provider[]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setProvider(item)}
                      className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${provider === item ? 'bg-white text-slate-950 shadow-sm ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-900'}`}
                    >
                      {item === 'codex' ? 'Codex' : 'Claude'}
                    </button>
                  ))}
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-2.5 py-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">选择模型（单选）</span>
                      <span className="rounded-md bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700 ring-1 ring-blue-100">
                        {selectedModelMeta?.name || '未选择'}
                      </span>
                    </div>
                    <div className="max-h-52 overflow-auto p-2">
                      {MODEL_CATALOG[provider].map((item) => {
                        const checked = item.id === model;
                        return (
                          <label
                            key={item.id}
                            className={`flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs ${checked ? 'bg-white ring-1 ring-blue-100' : 'hover:bg-white'}`}
                          >
                            <input
                              type="radio"
                              name="debug-model"
                              className="h-3.5 w-3.5"
                              checked={checked}
                              onChange={() => setModel(item.id)}
                            />
                            <span className="min-w-0 flex-1 truncate font-medium text-slate-700">{item.name}</span>
                            <span className="shrink-0 text-[10px] font-semibold text-slate-400">{item.vendor}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      思考程度
                      <select
                        value={reasoningEffort}
                        onChange={(e) => setReasoningEffort(e.target.value as ReasoningEffort)}
                        className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700"
                      >
                        {REASONING_EFFORT_OPTIONS.map((item) => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </select>
                    </label>
                    <span className="mt-2 block text-[11px] font-medium leading-4 text-slate-400">
                      {REASONING_EFFORT_OPTIONS.find((item) => item.id === reasoningEffort)?.note}
                    </span>
                  </div>
                </div>
                {selectedModelMeta?.note && (
                  <div className="mt-1.5 text-[11px] text-slate-400">{selectedModelMeta.note}</div>
                )}
              </div>
            </div>

            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="mb-3 font-bold">运行结果</h2>
                {!result && !running && (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
                    运行后在这里查看模型输出与判定结果。
                  </div>
                )}
                {running && (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-sm font-semibold text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin" />模型运行中，请稍候…
                  </div>
                )}
                {result && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-bold ${labelTone(result.predictedLabel)}`}>
                        判定：{result.predictedLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">
                        <Timer className="h-3.5 w-3.5" />{result.latencyMs} ms
                      </span>
                      <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">
                        {selectedModelMeta?.name || result.model}
                      </span>
                    </div>
                    <div>
                      <div className="mb-1 text-xs font-bold text-slate-500">模型原始输出</div>
                      <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 text-slate-800">{result.rawModelOutput || '（空输出）'}</pre>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-1 flex items-center gap-2">
                  <MessageCircleQuestion className="h-4 w-4 text-blue-600" />
                  <h2 className="font-bold">追问</h2>
                </div>
                <p className="mb-3 text-[11px] leading-4 text-slate-400">
                  基于上方运行的 case 继续提问，模型会带着刚才的 Prompt、JSON 和输出上下文回答。
                </p>

                {!result ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-400">
                    先运行一次调试，之后就能在这里接着追问。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {followUps.length > 0 && (
                      <div className="max-h-80 space-y-2 overflow-auto pr-1">
                        {followUps.map((turn, index) => (
                          <div
                            key={index}
                            className={turn.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                          >
                            <div
                              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-xs leading-5 ${
                                turn.role === 'user'
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-slate-100 text-slate-800 ring-1 ring-slate-200'
                              }`}
                            >
                              {turn.content}
                            </div>
                          </div>
                        ))}
                        {followUpRunning && (
                          <div className="flex justify-start">
                            <div className="inline-flex items-center gap-1.5 rounded-2xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-500 ring-1 ring-slate-200">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />思考中…
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {followUpError && (
                      <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
                        {followUpError}
                      </div>
                    )}

                    <div className="flex items-end gap-2">
                      <textarea
                        value={followUpInput}
                        onChange={(e) => setFollowUpInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            if (!followUpRunning) askFollowUp();
                          }
                        }}
                        rows={2}
                        className="min-h-[2.5rem] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs leading-5 outline-none focus:border-blue-500"
                        placeholder="手动输入追问内容，比如“为什么判成 badcase？”（⌘/Ctrl + Enter 发送）"
                      />
                      <button
                        type="button"
                        onClick={askFollowUp}
                        disabled={followUpRunning || !followUpInput.trim()}
                        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
                      >
                        {followUpRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                        发送
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
