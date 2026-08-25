import type { Metadata } from 'next';
import RumProvider from './components/RumProvider';
import { ClientScripts } from './components/ClientScripts';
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
      </head>
      <body>
        <ClientScripts />
        <RumProvider />
        {children}
      </body>
    </html>
  );
}
