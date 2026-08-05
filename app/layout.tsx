import type { Metadata } from 'next';
import Script from 'next/script';
import RumProvider from './components/RumProvider';
import { RushBridgeScript } from './_rush-bridge-script';
import './globals.css';

export const metadata: Metadata = {
  title: 'PromptEval Regression Console',
  description: 'Prompt 调试、Dataset 管理与回归评测平台',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <RushBridgeScript />
        <Script
          id="permission-check"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
    (async function() {
      const pathname = window.location.pathname;
      const isDevelopmentHost = window.location.port === '8000' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      const isPromptEvalAppPath = pathname === '/' || pathname === '/workbench' || pathname === '/prompts' || pathname === '/datasets' || pathname === '/runs' || pathname.startsWith('/runs/') || pathname === '/style-preview' || pathname === '/style-preview/';
      if (isDevelopmentHost && isPromptEvalAppPath) {
        return;
      }
      if (pathname === '/style-preview' || pathname === '/style-preview/') {
        return;
      }

      const url = 'https://www.zhenguanyu.com/api/home/v2/user/info';
      const loginUrl = 'https://account.zhenguanyu.com/login?service=' + encodeURIComponent(window.location.href);

      function handleAuthError(status, error) {
        console.error('[Permission Service] 权限检查失败:', status, error);
        if (status === 401) {
          window.location.href = loginUrl;
        }
      }

      try {
        if (typeof fetch !== 'undefined') {
          const response = await fetch(url, {
            method: 'GET',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
            },
          });

          if (!response.ok) {
            handleAuthError(response.status, response.statusText);
          }
        } else {
          await new Promise(function(resolve, reject) {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', url, true);
            xhr.withCredentials = true;
            xhr.setRequestHeader('Content-Type', 'application/json');

            xhr.onload = function() {
              if (xhr.status >= 200 && xhr.status < 300) {
                resolve(xhr);
              } else {
                handleAuthError(xhr.status, xhr.statusText);
                reject(new Error('HTTP ' + xhr.status));
              }
            };

            xhr.onerror = function() {
              handleAuthError(0, 'Network error');
              reject(new Error('Network error'));
            };

            xhr.send();
          });
        }
      } catch (error) {
        console.error('[Login Service] 登录检查失败:', error);
        window.location.href = loginUrl;
      }
    })();
  `,
          }}
        />
      </head>
      <body>
        <RumProvider />{children}</body>
    </html>
  );
}
