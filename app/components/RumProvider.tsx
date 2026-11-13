'use client';

/**
 * RUM 初始化组件
 * 使用 @octopus-sdk/browser-rum 进行前端监控
 * 
 * 注意：此组件使用 'use client' 指令，确保只在客户端执行
 * 避免 SSR 时使用浏览器 API（如 window、document）
 */

import { useEffect } from 'react';
import { octopusRum } from '@octopus-sdk/browser-rum';

// 从 SDK 公共入口派生 beforeSend 的 event 类型。不要 import SDK 的
// lib/esm/** 深路径：那是内部构建产物，只因当前版本 package.json 没有
// exports 字段才碰巧能解析；依赖写的是 latest，SDK 一加 exports 就会
// 在 next build 阶段报 TS2307。
type RumInitArg = Parameters<typeof octopusRum.init>[0];
type RumBeforeSend = NonNullable<RumInitArg['beforeSend']>;
type RumEventArg = Parameters<RumBeforeSend>[0];

// 初始化标志，避免重复初始化
let isInitialized = false;

// Rush 预览 iframe 的唯一标识
const RUSH_PREVIEW_IFRAME_ID = 'rush-preview-iframe';

// 收集服务的绝对 URL（惰性解析）。beforeSend 过滤指向它的资源事件时用
// origin+pathname 精确匹配，而不是子串匹配——子串过滤可被「任意 URL 拼
// ?x=<收集服务地址>」构造绕过（CWE-020，对外项目安全扫描高频拦截项，
// 旧模板即此模式）。解析失败按「永不匹配」降级：宁可多上报不误过滤。
let __rushCollectUrl: URL | null | undefined;
const __rushGetCollectUrl = function(): URL | null {
  if (__rushCollectUrl === undefined) {
    try {
      __rushCollectUrl = new URL("https://jotl97ayswo1-preview.rush.zhenguanyu.com/agent/api/rum/events");
    } catch (err) {
      __rushCollectUrl = null;
    }
  }
  return __rushCollectUrl;
};

// 判断资源事件 URL 是否指向收集服务（相对 URL 按当前页面 origin 解析）
const __rushIsCollectUrl = function(rawUrl: string | undefined): boolean {
  const collect = __rushGetCollectUrl();
  if (!collect || !rawUrl) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    return parsed.origin === collect.origin && parsed.pathname === collect.pathname;
  } catch (err) {
    return false;
  }
};

// Debug RUM 函数：将错误事件上报到 Agent API
// 参数类型必须与 SDK beforeSend 的签名 (event: RumEvent, context: RumEventDomainContext)
// 兼容：context 是一组无索引签名接口的联合类型，声明成 Record<string, unknown>
// 会在 next build 的类型检查阶段报 TS2345（next dev 不查类型，只在生产构建暴露）。
// 这里只透传给 JSON.stringify，用 unknown 即可。
const __debugRum = function(event: RumEventArg, context: unknown) {
  // 只在 Rush 预览 iframe 中执行
  if (typeof window !== 'undefined' && window.name !== RUSH_PREVIEW_IFRAME_ID || event.type !== 'error') {
    return;
  }

  try {
    fetch('https://jotl97ayswo1-preview.rush.zhenguanyu.com/agent/api/rum/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'jotl97ayswo1',
        event: event,
        context: context,
        timestamp: Date.now()
      })
    }).catch(function(err) {
      console.warn('[RUM Debug] Failed to report error:', err);
    });
  } catch (err) {
    console.warn('[RUM Debug] Failed to report error:', err);
  }
};

export default function RumProvider() {
  useEffect(() => {
    // 避免重复初始化
    if (isInitialized) {
      return;
    }

    try {
      octopusRum.init({
        site: 'octopus-ingest-cn.zhenguanyu.com',
        service: 'jotl97ayswo1',
        env: 'online',
        version: '1794566607424',
        applicationId: '56160570-d644-47ab-8ad8-998b9f5cad24',
        clientToken: '9fffd4d01f244ddbaf1f79db3ce575be',
        trackUserInteractions: true,
        trackResources: true,
        trackViewsManually: false,
        beforeSend: function(event, context) {
          // 过滤掉指向收集服务的事件，避免循环上报（__rushIsCollectUrl 精确匹配，
          // 旧版 url.includes 子串匹配可被绕过，见组件头部注释）
          if (event.type === 'resource' &&
            __rushIsCollectUrl((event as { resource?: { url?: string } }).resource?.url)) {
            return false; // 不发送这个事件
          }

          // 调用 debug 函数上报到 Agent
          __debugRum(event, context);

          // 返回 true 继续正常上报到 Octopus
          return true;
        }
      });

      isInitialized = true;
      console.log('[RUM] ✅ 初始化成功');
    } catch (error) {
      console.error('[RUM] ❌ 初始化失败:', error);
    }
  }, []);

  // 此组件不渲染任何内容
  return null;
}
