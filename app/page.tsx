import { Database, Globe, Server, Zap } from 'lucide-react';

const techStack = [
  { name: 'Next.js 16', icon: Globe },
  { name: 'React 19', icon: Zap },
  { name: 'API Routes', icon: Server },
  { name: 'Supabase', icon: Database },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white flex items-center justify-center p-6">
      <div className="text-center space-y-6 max-w-lg">
        {/* Logo */}
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-xl bg-emerald-500 mx-auto">
          <Zap className="w-8 h-8 text-white" strokeWidth={2.5} />
        </div>

        {/* 标题 */}
        <h1 className="text-4xl font-bold">欢迎使用 Rush</h1>

        <p className="text-zinc-500 dark:text-zinc-400">
          您的项目正在创建中，AI 正在为您生成代码...
        </p>

        {/* 技术栈 */}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          {techStack.map(({ name, icon: Icon }) => (
            <span
              key={name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
            >
              <Icon className="w-3.5 h-3.5" />
              {name}
            </span>
          ))}
        </div>

        <div className="flex items-center justify-center gap-1.5 pt-2">
          <div className="w-2 h-2 rounded-full bg-emerald-500 animate-bounce [animation-delay:0ms]" />
          <div className="w-2 h-2 rounded-full bg-emerald-500 animate-bounce [animation-delay:150ms]" />
          <div className="w-2 h-2 rounded-full bg-emerald-500 animate-bounce [animation-delay:300ms]" />
        </div>
      </div>
    </main>
  );
}
