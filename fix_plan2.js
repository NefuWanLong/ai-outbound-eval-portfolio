const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

// 1. Change header container
const oldHeaderStart = `<div className="relative flex flex-wrap md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-b border-slate-100 px-5 py-4 w-full">`;
const newHeaderStart = `<div className="relative flex flex-wrap md:flex-nowrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-100 px-5 py-4 w-full">`;
code = code.replace(oldHeaderStart, newHeaderStart);

// 2. Change Left side container
const oldLeftStart = `<div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 md:pr-4">`;
const newLeftStart = `<div className="flex items-center gap-x-3 gap-y-1 min-w-0 flex-1">`;
code = code.replace(oldLeftStart, newLeftStart);

// 3. Update Name max-w to let it truncate if very small screen, but mostly take flex space
const oldName = `className="text-sm font-bold text-slate-900 hover:text-blue-600 transition text-left truncate max-w-[200px] lg:max-w-[300px]"`;
const newName = `className="text-sm font-bold text-slate-900 hover:text-blue-600 transition text-left truncate"`;
code = code.replace(oldName, newName);

// 4. Update Dataset Name max-w
const oldDatasetEnd = `{batch.datasetName ? <span className="text-xs text-slate-400 truncate max-w-[150px] lg:max-w-[250px]" title={batch.datasetName}>{batch.datasetName}</span> : null}`;
const newDatasetEnd = `{batch.datasetName ? <span className="text-xs text-slate-400 truncate" title={batch.datasetName}>{batch.datasetName}</span> : null}`;
code = code.replace(oldDatasetEnd, newDatasetEnd);

// 5. Remove original creators block and update right side actions block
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
        <div className="ml-auto inline-flex flex-wrap md:flex-nowrap items-center gap-4 shrink-0">
          {creators.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-xs text-slate-400">
              <UserRound className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate max-w-[150px] lg:max-w-[250px]">
                {creators.join('、')}
              </span>
            </span>
          ) : null}
          <div className="inline-flex items-center gap-1.5 shrink-0">`;

code = code.replace(oldCreatorsSection, newCreatorsSection);

// We added an extra div wrapper inside the right section, so we need to close it.
// Find the end of the button group.
const oldMatrixEnd = `<button
              onClick={() => onAppendClick(batch)}
              className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
            >
              <Plus className="h-3 w-3 shrink-0" />追加评测
            </button>
          </Tooltip>
        </div>
      </div>`;

const newMatrixEnd = `<button
              onClick={() => onAppendClick(batch)}
              className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
            >
              <Plus className="h-3 w-3 shrink-0" />追加评测
            </button>
          </Tooltip>
          </div>
        </div>
      </div>`;

code = code.replace(oldMatrixEnd, newMatrixEnd);

fs.writeFileSync('app/analytics/page.tsx', code);
