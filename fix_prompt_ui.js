const fs = require('fs');
let code = fs.readFileSync('components/AppendModal.tsx', 'utf-8');

const oldAlert = `          {(tab === 'prompt') && (
            <div className=\"bg-blue-50 border-b border-blue-100 p-3 px-4 shrink-0 text-sm font-semibold text-blue-800\">
              批次内所有已评测过的模型都会在该 Prompt 版本上运行一遍：每个模型克隆自己已有的原始回复与人工标注结果，只重新执行评测，不重新生成回复。
            </div>
          )}`;

const newAlert = `          {(tab === 'prompt') && (
            <div className=\"bg-blue-50 border-b border-blue-100 p-3 px-4 shrink-0 text-sm flex flex-col gap-2\">
              <div className=\"font-semibold text-blue-800\">
                请选择需要重跑评测的模型：<span className=\"font-normal\">新 Prompt 将复用这些模型的已有生成结果和人工标注。</span>
              </div>
              <div className=\"flex flex-wrap gap-2 mt-1\">
                {Array.from(new Set([
                  ...(existingModels || []),
                  ...existingRuns.map(r => r.model)
                ])).map(model => (
                  <label key={model} className=\"flex items-center gap-1.5 bg-white px-2.5 py-1 rounded border border-blue-200 cursor-pointer hover:bg-blue-100 transition-colors shadow-sm\">
                    <input 
                      type=\"checkbox\" 
                      className=\"rounded border-blue-300 text-blue-600 focus:ring-blue-500 h-3.5 w-3.5\"
                      checked={selectedPromptModels.has(model)}
                      onChange={(e) => {
                        const next = new Set(selectedPromptModels);
                        if (e.target.checked) next.add(model);
                        else next.delete(model);
                        setSelectedPromptModels(next);
                      }}
                    />
                    <span className=\"text-blue-900 font-medium\">{model}</span>
                  </label>
                ))}
              </div>
            </div>
          )}`;

code = code.replace(oldAlert, newAlert);
fs.writeFileSync('components/AppendModal.tsx', code);
