#!/usr/bin/env node
/** 重试退避 + 空生成输入预判 验证脚本（纯函数，只读，不改数据） */
import { runWithRetry, isEmptyGeneratorInput } from '../lib/run-utils';
import { ModelApiError, RunCancelledDuringQueueError, isRetryableModelError } from '../lib/model-gateway';
import { normalizeGeneratorFieldVisibility } from '../lib/prompt-eval-types';

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` => ${detail}` : ''}`);
  if (!ok) failed += 1;
}

async function main() {
  // ── isRetryableModelError ──
  check('429 可重试', isRetryableModelError(new ModelApiError('429', 429)));
  check('500 可重试', isRetryableModelError(new ModelApiError('500', 500)));
  check('503 可重试', isRetryableModelError(new ModelApiError('503', 503)));
  check('400 不可重试', !isRetryableModelError(new ModelApiError('400', 400)));
  check('401 不可重试', !isRetryableModelError(new ModelApiError('401', 401)));
  check('403 不可重试', !isRetryableModelError(new ModelApiError('403', 403)));
  check('404 不可重试', !isRetryableModelError(new ModelApiError('404', 404)));
  check('超时可重试', isRetryableModelError(new Error('Model API 请求超时（超过 120s 无响应）')));
  check('普通 Error 不重试', !isRetryableModelError(new Error('something odd')));
  check('限流队列中被停止不重试', !isRetryableModelError(new RunCancelledDuringQueueError()));

  // ── runWithRetry：不可重试错误应立即放弃（只调用 1 次）──
  {
    let calls = 0;
    const res = await runWithRetry(async () => {
      calls += 1;
      throw new ModelApiError('400 bad', 400);
    }, 5);
    check('400 只调用 1 次', calls === 1, `calls=${calls}`);
    check('400 返回失败', !res.ok);
  }

  // ── runWithRetry：可重试错误最终成功，且有退避（耗时应 > 基础退避）──
  {
    let calls = 0;
    const t0 = Date.now();
    const res = await runWithRetry(async () => {
      calls += 1;
      if (calls < 3) throw new ModelApiError('429 rate', 429);
      return 'ok';
    }, 5);
    const elapsed = Date.now() - t0;
    check('429 第三次成功', res.ok && res.value === 'ok', `calls=${calls}`);
    // 两次退避：约 800ms + 1600ms（含抖动），至少 > 1.5s
    check('429 有退避等待', elapsed > 1500, `elapsed=${elapsed}ms`);
  }

  // ── runWithRetry：Retry-After 优先（这里给 0，应该很快）──
  {
    let calls = 0;
    const t0 = Date.now();
    const res = await runWithRetry(async () => {
      calls += 1;
      if (calls < 2) throw new ModelApiError('429', 429, 0);
      return 'ok';
    }, 5);
    const elapsed = Date.now() - t0;
    check('Retry-After=0 立即重试', res.ok && elapsed < 500, `elapsed=${elapsed}ms`);
  }

  // ── runWithRetry：重试次数耗尽返回失败 ──
  {
    let calls = 0;
    const res = await runWithRetry(async () => {
      calls += 1;
      throw new ModelApiError('503', 503, 0);
    }, 2);
    check('耗尽后失败', !res.ok, `calls=${calls}`);
    check('重试 2 次共 3 次调用', calls === 3, `calls=${calls}`);
  }

  // ── isEmptyGeneratorInput：开场白 case（无 messages、无 user_prompt）──
  {
    const visibility = normalizeGeneratorFieldVisibility({ messages: true, userPrompt: true });
    const emptyCase = { messages: [], target_turn: { user_prompt: '' } };
    const normalCase = { messages: [{ role: 'user', content: '你好' }], target_turn: { user_prompt: '' } };
    const promptOnly = { messages: [], target_turn: { user_prompt: '帮我查一下' } };
    check('空 messages + 空 prompt => 空输入', isEmptyGeneratorInput(emptyCase, visibility));
    check('有 messages => 非空', !isEmptyGeneratorInput(normalCase, visibility));
    check('有 user_prompt => 非空', !isEmptyGeneratorInput(promptOnly, visibility));
  }

  console.log(failed === 0 ? '\n✅ 全部用例通过' : `\n❌ ${failed} 个用例失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
