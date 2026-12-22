'use client';

import { useState } from 'react';
import type { FailureSampleInjectionConfig } from '@/lib/prompt-eval-types';

const signals = [['false_positive', '误报 FP'], ['false_negative', '漏报 FN'], ['true_positive', '正确检出 TP']] as const;

function Preview({ body }: { body: string }) {
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  async function preview() {
    setLoading(true);
    setError('');
    setText(undefined);
    try {
      const response = await fetch('/api/failure-samples', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      });
      const data = await response.json();
      if (!response.ok || typeof data.text !== 'string') throw new Error(data.error || '预览失败');
      setText(data.text);
    } catch (err) {
      setError(err instanceof Error ? err.message : '预览失败');
    } finally {
      setLoading(false);
    }
  }
  return <div>
    <button type="button" className="font-medium text-blue-600 disabled:opacity-50" disabled={loading} onClick={preview}>{loading ? '加载中…' : '预览注入内容'}</button>
    {error && <p role="alert" className="text-rose-600">{error}</p>}
    {text !== undefined && <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-white p-2">{text || '无匹配样本，本次不会注入。'}</pre>}
  </div>;
}

export default function FailureSampleSettings({ config, onChange, datasetId, generatorPromptId, models, caseId }: {
  config: FailureSampleInjectionConfig;
  onChange: (value: FailureSampleInjectionConfig) => void;
  datasetId?: string;
  generatorPromptId: string | null;
  models: string[];
  caseId?: string;
}) {
  const [selected, setSelected] = useState('');
  const model = models.includes(selected) ? selected : models[0];
  const body = JSON.stringify({ datasetId, generatorPromptId, model, config, caseId });
  return <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
    <label className="flex items-center gap-2 font-semibold">
      <input type="checkbox" checked={config.enabled} onChange={e => onChange({ ...config, enabled: e.target.checked })} />生成时注入历史失败样本
    </label>
    {config.enabled && <>
      <div className="flex flex-wrap gap-2">信号（至少一项）
        {signals.map(([signal, label]) => {
          const checked = config.signals.includes(signal);
          return <label key={signal} className="flex items-center gap-1">
            <input type="checkbox" checked={checked} disabled={checked && config.signals.length === 1}
              onChange={() => onChange({ ...config, signals: checked ? config.signals.filter(s => s !== signal) : [...config.signals, signal] })} />{label}
          </label>;
        })}
      </div>
      <div className="flex flex-wrap gap-3">
        {([['maxSamples', '样本上限', 1, 20], ['maxChars', '字符上限', 500, 30000]] as const).map(([key, label, min, max]) =>
          <label key={key}>{label}（{min}–{max}）
            <input className="w-20 rounded border border-slate-200 bg-white px-2 py-1" type="number" min={min} max={max} defaultValue={config[key]}
              onChange={e => onChange({ ...config, [key]: Math.min(max, Math.max(min, Math.floor(e.target.valueAsNumber || min))) })}
              onBlur={e => { e.target.value = String(config[key]); }} />
          </label>)}
      </div>
      {models.length > 1 && <label>预览评测模型 <select className="max-w-full" value={model} onChange={e => setSelected(e.target.value)}>{models.map(id => <option key={id}>{id}</option>)}</select></label>}
      {datasetId && model ? <Preview key={body} body={body} /> : <p>请先选择数据集和评测模型。</p>}
    </>}
  </div>;
}
