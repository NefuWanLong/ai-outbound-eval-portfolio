const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldHeaderStart = `<div className="relative flex flex-wrap md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-b border-slate-100 px-5 py-4 w-full">`;
const newHeaderStart = `<div className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-100 px-5 py-4 w-full">`;

const oldLeftStart = `<div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 md:pr-4">`;
const newLeftStart = `<div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 flex-1">`;

code = code.replace(oldHeaderStart, newHeaderStart);
code = code.replace(oldLeftStart, newLeftStart);

// Remove the max-widths since it has all the space now, and let it truncate naturally or wrap
// Let's actually keep truncate max-w but maybe increase them or remove max-w and let flex layout handle it.
code = code.replace(/max-w-\[200px\] lg:max-w-\[300px\]/g, "");
code = code.replace(/truncate max-w-\[150px\] lg:max-w-\[250px\]/g, "truncate block");
code = code.replace(/<span className="text-xs text-slate-400 truncate block"/g, `<span className="text-xs text-slate-400 shrink-0"`); 
// Actually if we just let it wrap or be part of flex it will naturally wrap

// Move creators into the right side container
const oldCreatorsSection = `{/* 执行人（居中） */}
        <div className="hidden md:flex items-center justify-center min-w-0">
          {creators.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-xs text-slate-400 min-w-0">
              <UserRound className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate max-w-[120px] lg:max-w-[200px]">
                {creators.join('、')}
              </span>
            </span>
          ) : null}
        </div>
        {/* 右侧操作按钮组 */}
        <div className="ml-auto md:ml-0 md:justify-self-end inline-flex flex-wrap items-center gap-1.5 shrink-0">`;

const newCreatorsSection = `{/* 执行人与右侧操作按钮组 */}
        <div className="inline-flex flex-wrap items-center gap-3 shrink-0 ml-auto">
          {creators.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-xs text-slate-400">
              <UserRound className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate max-w-[200px]">
                {creators.join('、')}
              </span>
            </span>
          ) : null}
          <div className="inline-flex flex-wrap items-center gap-1.5">`;

code = code.replace(oldCreatorsSection, newCreatorsSection);

// Close the inner div of the right side buttons
const oldMatrixEnd = `            <Tooltip content="追加 Case、模型或 Prompt">
              <button
                onClick={() => onAppendClick(batch)}
                className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
              >
                <Plus className="h-3 w-3 shrink-0" />追加评测
              </button>
            </Tooltip>
          </div>
        </div>
      </div>`;

const newMatrixEnd = `            <Tooltip content="追加 Case、模型或 Prompt">
              <button
                onClick={() => onAppendClick(batch)}
                className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
              >
                <Plus className="h-3 w-3 shrink-0" />追加评测
              </button>
            </Tooltip>
          </div>
          </div>
        </div>
      </div>`;

// Wait, I need to reliably close that div. Let's look closer.
fs.writeFileSync('test_code.js', code);
