#!/usr/bin/env node
/** 全局限流器 + 输出预算升级 验证脚本（纯逻辑，不发真实模型请求） */
import { SlidingWindowLimiter } from '../lib/model-rate-limiter';

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` => ${detail}` : ''}`);
  if (!ok) failed += 1;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  // ── 窗口内限额：limit=3 / 200ms，连发 9 个请求 ──
  {
    const limiter = new SlidingWindowLimiter(3, 200);
    const t0 = Date.now();
    const grantedAt: number[] = [];
    await Promise.all(
      Array.from({ length: 9 }, () =>
        limiter.acquire().then((ok) => {
          if (ok) grantedAt.push(Date.now() - t0);
        })
      )
    );
    check('9 个请求全部放行', grantedAt.length === 9, `granted=${grantedAt.length}`);

    // 任意 200ms 窗口内不应超过 3 个
    grantedAt.sort((a, b) => a - b);
    let maxInWindow = 0;
    for (let i = 0; i < grantedAt.length; i++) {
      let n = 0;
      for (let j = i; j < grantedAt.length; j++) {
        if (grantedAt[j] - grantedAt[i] < 200) n++;
      }
      maxInWindow = Math.max(maxInWindow, n);
    }
    check('任意窗口内不超过 3 个', maxInWindow <= 3, `maxInWindow=${maxInWindow}`);
    check('确实发生了排队等待', grantedAt[grantedAt.length - 1] >= 350, `last=${grantedAt[grantedAt.length - 1]}ms`);
  }

  // ── 未超限时立即放行（不引入额外延迟）──
  {
    const limiter = new SlidingWindowLimiter(10, 1000);
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 10 }, () => limiter.acquire()));
    check('未超限立即放行', Date.now() - t0 < 50, `elapsed=${Date.now() - t0}ms`);
  }

  // ── inWindow / waitMs ──
  {
    const limiter = new SlidingWindowLimiter(2, 150);
    await limiter.acquire();
    await limiter.acquire();
    check('inWindow 计数正确', limiter.inWindow === 2, `inWindow=${limiter.inWindow}`);
    check('窗口满时 waitMs > 0', limiter.waitMs() > 0, `waitMs=${limiter.waitMs()}`);
    await sleep(180);
    check('窗口过期后 waitMs = 0', limiter.waitMs() === 0, `waitMs=${limiter.waitMs()}`);
  }

  // ── 中止：排队中的请求可以被取消 ──
  {
    const limiter = new SlidingWindowLimiter(1, 500);
    await limiter.acquire(); // 占满窗口
    let aborted = false;
    const p = limiter.acquire(() => aborted).then((ok) => ok);
    await sleep(60);
    aborted = true;
    // 触发一次 pump（新增一个会立即被中止的排队者）
    void limiter.acquire(() => true);
    const granted = await Promise.race([p, sleep(300).then(() => 'timeout')]);
    check('排队中被中止返回 false', granted === false, `result=${granted}`);
  }

  // ── 中止：已中止的排队者不占用名额 ──
  {
    const limiter = new SlidingWindowLimiter(1, 1000);
    await limiter.acquire(); // 占满
    const a = limiter.acquire(() => true); // 立即中止
    const ra = await Promise.race([a, sleep(200).then(() => 'timeout')]);
    check('已中止者立即返回 false', ra === false, `result=${ra}`);
    check('中止者未占用窗口名额', limiter.inWindow === 1, `inWindow=${limiter.inWindow}`);
  }

  console.log(failed === 0 ? '\n✅ 全部用例通过' : `\n❌ ${failed} 个用例失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
