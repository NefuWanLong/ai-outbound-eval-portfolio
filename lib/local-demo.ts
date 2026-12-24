// 本地只读演示数据，不代表真实模型评测结果。
const createdAt = '2026-12-07T08:00:00.000Z';
export const demoDatasets = ['意向识别', '拒绝与退订', '预约回访'].map((name, i) => ({
  id: `demo-dataset-${i + 1}`, name: `【模拟】${name}测试集`, description: '离线页面演示数据，非真实客户信息',
  tags: ['模拟数据', '外呼'], createdAt, updatedAt: createdAt, totalCases: 12, readyCases: 12,
  missingJsonCases: 0, missingLabelCases: 0, invalidCases: 0,
}));
export const demoPrompts = ['外呼质检评审', '客户意向判断', '合规与退订检查'].map((name, i) => ({
  id: `demo-prompt-${i + 1}`, name: `【模拟】${name}`, description: '用于本地界面演示', tags: ['模拟数据'],
  draftSystemPrompt: '你是外呼质检员。根据对话判断回复是否符合要求，仅输出 goodcase 或 badcase。',
  sortOrder: i, createdAt, updatedAt: createdAt,
  versions: ['1.0', '2.0'].map((versionName, j) => ({ id: `demo-version-${i}-${j}`, promptId: `demo-prompt-${i + 1}`,
    versionName, systemPrompt: '你是外呼质检员。尊重用户意愿，不得在用户拒绝后继续营销。仅输出 goodcase 或 badcase。',
    note: '模拟版本', versionType: 'manual', contentHash: `demo-${i}-${j}`, sortOrder: j, createdAt })),
}));
const conversations = [
  ['我暂时不需要，谢谢。', '好的，不再打扰您，祝您生活愉快。'],
  ['明天下午再联系我吧。', '好的，我们将在明天下午与您联系。'],
  ['你们的服务多少钱？', '具体价格取决于套餐，我可以先为您介绍服务内容。'],
  ['别再给我打电话了。', '抱歉打扰，我们会记录您的退订意愿。'],
];
export function demoCases(datasetId: string) {
  return Array.from({ length: 12 }, (_, i) => ({
    id: `${datasetId}-case-${i + 1}`, datasetId, sampleId: `DEMO-${String(i + 1).padStart(3, '0')}`,
    messages: [{ role: 'assistant', content: '您好，方便了解一下我们的服务吗？' }, { role: 'user', content: conversations[i % 4][0] }],
    targetTurn: { original_text: conversations[i % 4][1] }, problemTypes: [i % 3 === 0 ? '拒绝处理' : '意向识别'],
    severity: 'P2', labelComment: '模拟人工标注', expectedBehavior: '尊重用户意愿，准确回复', contextMode: 'full', meta: {},
    sessionId: `demo-session-${i + 1}`, annotator: '模拟标注员', reviewStatus: 'reviewed', status: 'ready', testable: true,
    versionNo: 1, createdAt, updatedAt: createdAt,
  }));
}
export const demoRuns = Array.from({ length: 6 }, (_, i) => ({
  id: `demo-run-${i + 1}`, name: `【模拟】回归评测 ${i + 1}`, promptId: demoPrompts[i % 3].id,
  promptName: demoPrompts[i % 3].name, promptVersionId: demoPrompts[i % 3].versions[0].id, versionName: '1.0',
  datasetId: demoDatasets[i % 3].id, datasetName: demoDatasets[i % 3].name, model: 'demo-model（模拟）',
  generatorModel: null, useGenerator: false, createdBy: 'local', runScope: 'all', concurrency: 1, retryCount: 0,
  status: 'completed', totalCases: 12, testableCases: 12, actualRunCases: 12, matchedCases: 9 + i % 3,
  mismatchedCases: 3 - i % 3, undecidedCases: 0, parseFailedCases: 0, apiFailedCases: 0, skippedCases: 0,
  unscorableCases: 0, runFailedCases: 0, accuracy: (9 + i % 3) / 12, manualMatchedCases: 0, manualMismatchedCases: 0,
  manualAccuracy: null, skippedSummary: {}, startedAt: createdAt, finishedAt: createdAt,
  batchKey: `demo-run-${i + 1}`, batchRunCount: 1, batchPromptCount: 1, batchModelCount: 1,
  batchActualCases: 12, batchMatchedCases: 9 + i % 3, batchAccuracy: (9 + i % 3) / 12,
}));
export function localDemoResponse(pathname: string, search: URLSearchParams): unknown | undefined {
  if (pathname === '/api/datasets') return { datasets: demoDatasets };
  if (pathname === '/api/prompts') return { prompts: demoPrompts };
  if (pathname === '/api/prompt-groups') return { groups: [] };
  if (pathname === '/api/runs') return { runs: demoRuns.filter(r => !search.get('datasetId') || r.datasetId === search.get('datasetId')) };
  const match = pathname.match(/^\/api\/datasets\/([^/]+)(?:\/(cases)(?:\/([^/]+))?)?$/);
  if (match) {
    const dataset = demoDatasets.find(d => d.id === match[1]);
    if (!dataset) return undefined;
    if (match[3]) return { case: demoCases(dataset.id).find(c => c.id === match[3]) };
    if (match[2]) return { cases: demoCases(dataset.id), problemTypeCounts: { '拒绝处理': 4, '意向识别': 8 } };
    return { dataset };
  }
  return undefined;
}
