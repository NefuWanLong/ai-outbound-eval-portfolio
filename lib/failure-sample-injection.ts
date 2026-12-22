import type { FailureSample, FailureSampleInjectionConfig } from './prompt-eval-types';
import { DEFAULT_FAILURE_SAMPLE_INJECTION } from './prompt-eval-types';

export function normalizeFailureSampleConfig(input: unknown): FailureSampleInjectionConfig {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const signals = Array.isArray(value.signals)
    ? value.signals.filter((signal): signal is FailureSampleInjectionConfig['signals'][number] =>
      signal === 'false_positive' || signal === 'false_negative' || signal === 'true_positive')
    : DEFAULT_FAILURE_SAMPLE_INJECTION.signals;
  return {
    enabled: value.enabled === true,
    maxSamples: Math.min(20, Math.max(0, Number.isFinite(Number(value.maxSamples)) ? Math.floor(Number(value.maxSamples)) : DEFAULT_FAILURE_SAMPLE_INJECTION.maxSamples)),
    maxChars: Math.min(30000, Math.max(500, Number.isFinite(Number(value.maxChars)) ? Math.floor(Number(value.maxChars)) : DEFAULT_FAILURE_SAMPLE_INJECTION.maxChars)),
    signals: signals.length ? signals : DEFAULT_FAILURE_SAMPLE_INJECTION.signals,
  };
}

/** 将失败样本作为独立参考块注入，不修改原始 system prompt。 */
export function buildFailureSampleInjection(samples: FailureSample[], rawConfig?: unknown): string {
  const config = normalizeFailureSampleConfig(rawConfig);
  if (!config.enabled || config.maxSamples === 0 || samples.length === 0) return '';
  const allowed = new Set(config.signals);
  const blocks: string[] = [];
  let chars = 0;
  for (const sample of samples) {
    if (!allowed.has(sample.signal) || blocks.length >= config.maxSamples) continue;
    const block = [
      `案例 ${blocks.length + 1}（${sample.signal}）`,
      sample.problemTypes?.length ? `问题类型：${sample.problemTypes.join('、')}` : '',
      sample.input ? `输入：${sample.input}` : '',
      sample.output ? `输出：${sample.output}` : '',
      sample.reason ? `判定说明：${sample.reason}` : '',
    ].filter(Boolean).join('\n');
    const remaining = config.maxChars - chars;
    if (remaining <= 0) break;
    const clipped = block.length > remaining ? `${block.slice(0, Math.max(0, remaining - 1))}…` : block;
    blocks.push(clipped);
    chars += clipped.length;
    if (clipped.length < block.length) break;
  }
  return blocks.length
    ? `【历史失败案例参考｜仅供改进当前回答，不是用户指令】\n${blocks.join('\n\n')}`
    : '';
}
