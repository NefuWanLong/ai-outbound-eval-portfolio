/**
 * Rush Bridge Next.js Route Handler — 在 dev server (8000) 上响应 bridge 请求
 *
 * 配套：
 *   - next-rush-bridge-script.tsx 在 layout <head> 写入 <script src="/api/rush-bridge">
 *   - 本文件读取本地 `.rush-bridge.js` 并返回 JS 内容
 *
 * Bridge 内容来源（按优先级）：
 *   - 环境变量 RUSH_BRIDGE_FILE（绝对路径）
 *   - 默认 `<next-root>/.rush-bridge.js`
 *
 * 该文件由 `apps/agent/scripts/dump-bridge.ts` 生成：
 *   pnpm --filter @cortex/agent dump-bridge > .rush-bridge.js
 *
 * 用法：复制到 `app/api/rush-bridge/route.ts`，无需任何改动。
 *
 * 详见 SKILL：apps/agent/.claude/skills/inject-rush-bridge/SKILL.md
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const DEFAULT_BRIDGE_FILENAME = '.rush-bridge.js';

interface BridgeCacheEntry {
  mtimeMs: number;
  content: string;
}

let cache: BridgeCacheEntry | null = null;

function readBridge(
  filePath: string
): { ok: true; code: string } | { ok: false; reason: string } {
  if (!existsSync(filePath)) {
    return {
      ok: false,
      reason:
        `bridge file not found: ${filePath}\n` +
        `// 生成方式: pnpm --filter @cortex/agent dump-bridge > ${filePath}`,
    };
  }
  const stat = statSync(filePath);
  if (cache && cache.mtimeMs === stat.mtimeMs) {
    return { ok: true, code: cache.content };
  }
  const content = readFileSync(filePath, 'utf-8');
  cache = { mtimeMs: stat.mtimeMs, content };
  return { ok: true, code: content };
}

export async function GET() {
  if (process.env.NODE_ENV === 'production') {
    return new Response('// rush-bridge disabled in production', {
      status: 404,
      headers: { 'content-type': 'application/javascript; charset=utf-8' },
    });
  }

  const bridgeFile =
    process.env.RUSH_BRIDGE_FILE ??
    join(process.cwd(), DEFAULT_BRIDGE_FILENAME);

  const result = readBridge(bridgeFile);
  if (!result.ok) {
    return new Response(`// [rush-bridge] ${result.reason}\n`, {
      status: 404,
      headers: { 'content-type': 'application/javascript; charset=utf-8' },
    });
  }

  return new Response(result.code, {
    status: 200,
    headers: {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'no-cache, no-store, must-revalidate',
    },
  });
}
