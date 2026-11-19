import type { Metadata } from 'next';
import RumProvider from './components/RumProvider';
import { ClientScripts } from './components/ClientScripts';
import { RushBridgeScript } from './_rush-bridge-script';
import { AccessGate } from '@/components/AccessGate';
import './globals.css';

export const metadata: Metadata = {
  title: 'AI 外呼模型评测平台',
  description: 'AI 外呼模型评测平台：Prompt 调试、Dataset 管理与回归评测',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <head>
        <RushBridgeScript />
      </head>
      <body>
        <ClientScripts />
        <RumProvider />
        <AccessGate>{children}</AccessGate>
      </body>
    </html>
  );
}
