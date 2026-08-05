/**
 * Rush Bridge Next.js 注入组件 — 框架级注入（自包含，无需 8001 proxy）
 *
 * 渲染 <script src="/api/rush-bridge"> 到 layout 的 <head>。
 * Bridge 内容由配套的 Route Handler `app/api/rush-bridge/route.ts` 从本地
 * `.rush-bridge.js` 文件读取并返回。
 *
 * 为什么走 /api/rush-bridge 而不是 /__rush_bridge.js？
 *   - Next.js App Router 中下划线前缀的目录会被识别为 private folder（不参与路由）。
 *   - 用 `/api/rush-bridge` 走标准 Route Handler 约定，无需改 next.config.js。
 *   - script id 仍是 `rush-bridge`，data-source 标记为 next-component，
 *     与 Vite plugin 在 host 层用同样语义识别。
 *
 * 适用模板：template/nextjs-fullstack-test (Next.js App Router)
 *
 * 用法：
 *   1. 复制本文件 → app/_rush-bridge-script.tsx
 *      下划线前缀避免被识别为路由段（这是文件不是文件夹，private 规则也会跳过）。
 *   2. 复制 next-rush-bridge-route.ts → app/api/rush-bridge/route.ts
 *   3. 在 app/layout.tsx 的 <head> 内渲染 <RushBridgeScript />
 *   4. 生成 bridge 内容（一次即可）：
 *        pnpm --filter @cortex/agent dump-bridge > .rush-bridge.js
 *
 * 详见 SKILL：apps/agent/.claude/skills/inject-rush-bridge/SKILL.md
 */

import Script from 'next/script';

interface RushBridgeScriptProps {
  /**
   * Bridge 资源 URL。默认 `/api/rush-bridge`，由 Route Handler 响应。
   */
  src?: string;
}

const SCRIPT_ID = 'rush-bridge';
const DEFAULT_SRC = '/api/rush-bridge';

export function RushBridgeScript({
  src = DEFAULT_SRC,
}: RushBridgeScriptProps = {}) {
  if (process.env.NODE_ENV === 'production') return null;

  return (
    <Script
      id={SCRIPT_ID}
      src={src}
      data-source="next-component"
      strategy="beforeInteractive"
    />
  );
}

export default RushBridgeScript;
