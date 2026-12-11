import assert from 'node:assert/strict';
import { buildGeneratorMessages, resolveGeneratorSystemPrompt } from '../lib/run-utils';
import { DEFAULT_GENERATOR_FIELD_VISIBILITY } from '../lib/prompt-eval-types';
import { runEvaluation, resetModelGatewayCache } from '../lib/model-gateway';
import { resetModelRpmLimiter } from '../lib/model-rate-limiter';
import type { GenerationAttempt } from '../lib/generation-snapshot';

async function main() {
  const original = globalThis.fetch;
  const events: GenerationAttempt[] = [];
  let mode = 'retry';
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    // This mock handles every network request: never reach production.
    if (!body.model) return new Response('{}', { status: 503 });
    calls++;
    const prepared = events.at(-1)!;
    assert.equal(prepared.status, 'prepared');
    assert.deepEqual(prepared.body, body);
    assert.equal(JSON.stringify(prepared).includes('Authorization'), false);
    assert.equal(JSON.stringify(prepared).includes('apiKey'), false);
    if (mode === 'network') throw new Error('fetch failed');
    return new Response(JSON.stringify({ choices: [{ message: { content: mode === 'retry' && calls === 1 ? '' : 'ok' }, finish_reason: mode === 'retry' && calls === 1 ? 'length' : 'stop' }] }), { status: mode === 'http' ? 400 : 200 });
  };
  const observe = async (a: GenerationAttempt) => { events.push(structuredClone(a)); };
  try {
    resetModelGatewayCache(); resetModelRpmLimiter();
    await runEvaluation({ model: 'mock', systemPrompt: ' system ', messages: [{ role: 'user', content: 'history' }, { role: 'assistant', content: 'answer' }, { role: 'user', content: 'current' }], onGenerationAttempt: observe });
    assert.equal(calls, 2);
    assert.deepEqual(events.filter(e => e.status === 'prepared').map(e => e.body.max_tokens), [4096, 8192]);
    assert.deepEqual(events[0].body.messages.map(m => m.content), ['system', 'history', 'answer', 'current']);
    mode = 'ok'; events.length = 0;
    await runEvaluation({ model: 'mock', systemPrompt: '', messages: [{ role: 'user', content: 'only' }], onGenerationAttempt: observe });
    assert.deepEqual(events[0].body.messages, [{ role: 'user', content: 'only' }]);
    events.length = 0;
    const chat = buildGeneratorMessages({ messages: [{ role: 'assistant', content: '历史回复' }, { role: 'user', content: '家长最后一句' }], userPrompt: '任务背景' }, DEFAULT_GENERATOR_FIELD_VISIBILITY);
    await runEvaluation({ model: 'mock', systemPrompt: resolveGeneratorSystemPrompt({ generatorSystemPrompt: '系统Prompt' }, chat), messages: chat.filter(m => m.role !== 'system'), onGenerationAttempt: observe });
    assert.deepEqual(events[0].body.messages, [
      { role: 'system', content: '系统Prompt\n\n【任务背景与要求】\n任务背景' },
      { role: 'assistant', content: '历史回复' },
      { role: 'user', content: '家长最后一句' },
    ]);
    events.length = 0;
    const onlyBackground = buildGeneratorMessages({ messages: [], userPrompt: '仅背景' }, DEFAULT_GENERATOR_FIELD_VISIBILITY);
    await runEvaluation({ model: 'mock', systemPrompt: resolveGeneratorSystemPrompt({}, onlyBackground), messages: [], onGenerationAttempt: observe });
    assert.deepEqual(events[0].body.messages, [{ role: 'system', content: '【任务背景与要求】\n仅背景' }]);
    mode = 'http'; events.length = 0;
    await assert.rejects(runEvaluation({ model: 'mock', messages: [], onGenerationAttempt: observe }));
    assert.equal(events.at(-1)?.httpStatus, 400);
    mode = 'network'; events.length = 0;
    await assert.rejects(runEvaluation({ model: 'mock', messages: [], onGenerationAttempt: observe }));
    assert.equal(events.at(-1)?.status, 'transport_uncertain');
    const before = calls;
    await assert.rejects(runEvaluation({ model: 'mock', messages: [], onGenerationAttempt: async () => { throw new Error('persistence unavailable'); } }));
    assert.equal(calls, before, 'persistence failure must prevent dispatch');
    console.log('PASS generation snapshots: body parity, retry budgets, zero-shot, HTTP failure, transport uncertainty, fail closed');
  } finally { globalThis.fetch = original; }
}
main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
