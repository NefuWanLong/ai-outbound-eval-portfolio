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

// 初始化标志，避免重复初始化
let isInitialized = false;

// Rush 预览 iframe 的唯一标识
const RUSH_PREVIEW_IFRAME_ID = 'rush-preview-iframe';

// Debug RUM 函数：将错误事件上报到 Agent API
const __debugRum = function(event: Record<string, unknown>, context: Record<string, unknown>) {
  // 只在 Rush 预览 iframe 中执行
  if ((typeof window !== 'undefined' && window.name !== RUSH_PREVIEW_IFRAME_ID) || event.type !== 'error') {
    return;
  }

  try {
    const endpoint = `${window.location.origin}/agent/api/rum/events`;

    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'jotl97ayswo1',
        event: event,
        context: context,
        timestamp: Date.now()
      }),
      keepalive: true
    }).catch(function() {
      // RUM debug 上报失败不应影响业务流程，也不应在页面上制造“运行成功但报错”的噪音。
    });
  } catch {
    // 忽略 debug 上报异常，真实业务错误仍会由 Octopus RUM 正常处理。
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
        version: '1785899233898',
        applicationId: '56160570-d644-47ab-8ad8-998b9f5cad24',
        clientToken: '9fffd4d01f244ddbaf1f79db3ce575be',
        trackUserInteractions: true,
        trackResources: true,
        trackViewsManually: false,
        beforeSend: function(event, context) {
          // 过滤掉指向收集服务的事件，避免循环上报
          if (event.type === 'resource' &&
            (event as { resource?: { url?: string } }).resource?.url?.includes('https://jotl97ayswo1-preview.rush.zhenguanyu.com//agent/api/rum/events')) {
            return false; // 不发送这个事件
          }

          // 调用 debug 函数上报到 Agent
          __debugRum(event as unknown as Record<string, unknown>, context as unknown as Record<string, unknown>);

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
