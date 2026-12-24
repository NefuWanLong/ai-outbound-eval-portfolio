/**
 * 本地作品集演示数据。
 * 仅在 LOCAL_AUTH_BYPASS=1 时使用，线上 Rush 不会进入这里。
 */
export const MOCK_DATASET_ID = 'mock-dataset-general';
export const MOCK_PROMPT_VERSION_ID = 'mock-prompt-version-v18';

export const mockProblemTypes = [
  { id: 'pt-06', code: '06', name: '家长提问后答非所问', display: '06｜家长提问后答非所问', sortOrder: 6, enabled: true, createdAt: '2026-12-01' },
  { id: 'pt-08', code: '08', name: '未针对家长的问题进行有效回应', display: '08｜未针对家长的问题进行有效回应', sortOrder: 8, enabled: true, createdAt: '2026-12-01' },
  { id: 'pt-13', code: '13', name: '无效方法重复/故障恢复不当', display: '13｜无效方法重复/故障恢复不当', sortOrder: 13, enabled: true, createdAt: '2026-12-01' },
  { id: 'pt-16', code: '16', name: '应暂停、转接或结束时仍继续推进', display: '16｜应暂停、转接或结束时仍继续推进', sortOrder: 16, enabled: true, createdAt: '2026-12-01' },
];

export const mockDatasets = [
  { id: MOCK_DATASET_ID, name: '通用外呼评测集', description: 'AI 外呼模型回归测试主数据集', tags: ['通用', '回归测试'], createdAt: '2026-12-09', updatedAt: '2026-12-24', totalCases: 315, readyCases: 315, missingJsonCases: 0, missingLabelCases: 0, invalidCases: 0 },
  { id: 'mock-dataset-regression', name: '问题类型回归集', description: '覆盖外呼常见错误行为的专项回归数据', tags: ['回归测试'], createdAt: '2026-12-08', updatedAt: '2026-12-23', totalCases: 240, readyCases: 240, missingJsonCases: 0, missingLabelCases: 0, invalidCases: 0 },
  { id: 'mock-dataset-rag', name: 'RAG A/B 评测集', description: '对比启用知识库前后的预标注与评测效果', tags: ['RAG', 'A/B'], createdAt: '2026-12-07', updatedAt: '2026-12-22', totalCases: 123, readyCases: 123, missingJsonCases: 0, missingLabelCases: 0, invalidCases: 0 },
];

export const mockPrompts = [
  { id: 'mock-prompt-general', name: '通用评审模板', description: '用于 AI 外呼质量回归测试的通用评测 Prompt', tags: ['通用', '回归测试'], draftSystemPrompt: '你是严谨的 AI 外呼质量评测员。请根据问题类型、用户问题、AI 实际回答与完整上下文输出评测结论。', versions: [{ id: MOCK_PROMPT_VERSION_ID, versionName: 'v18', systemPrompt: '你是严谨的 AI 外呼质量评测员。请根据问题类型、用户问题、AI 实际回答与完整上下文输出评测结论。', note: '加入死循环、重复回答和无效推进的区分规则', createdAt: '2026-12-24' }] },
  { id: 'mock-prompt-rule', name: '外呼规则评审', description: '按问题类型字典逐项判断外呼行为是否符合规则', tags: ['规则'], draftSystemPrompt: '按问题类型与判定标准，判断 AI 回答是否正确、完整、连贯。', versions: [{ id: 'mock-prompt-version-v7', versionName: 'v7', systemPrompt: '按问题类型与判定标准，判断 AI 回答是否正确、完整、连贯。', note: '优化重复回答判定', createdAt: '2026-12-23' }] },
];

export const mockModels = [
  { id: 'model-deepseek-v4-pro', name: 'DeepSeek-V4-Pro', ownedBy: 'model-platform', contextWindow: 128000, maxOutputTokens: 8192, category: 'generator' as const, source: 'discovered', endpointId: 'mock-default' },
  { id: 'model-deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', ownedBy: 'model-platform', contextWindow: 128000, maxOutputTokens: 8192, category: 'eval' as const, source: 'discovered', endpointId: 'mock-default' },
  { id: 'qwen3-embedding-0.6b', name: 'Qwen3-Embedding-0.6B', ownedBy: 'model-platform', contextWindow: 8192, maxOutputTokens: null, category: 'both' as const, source: 'discovered', endpointId: 'mock-default' },
];

const phrases = [
  ['case_3_151', '用户明确询问微信号，AI 未回答当前问题', ['06｜家长提问后答非所问'], '高'],
  ['case_3_149', '用户表示没有加到微信，AI 仍重复询问是否添加', ['13｜无效方法重复/故障恢复不当'], '高'],
  ['case_3_139', '用户连续两轮表达拒绝，AI 仍继续推进课程介绍', ['16｜应暂停、转接或结束时仍继续推进'], '高'],
  ['case_3_137', '用户正在开车，AI 没有暂停并继续要求操作', ['08｜未针对家长的问题进行有效回应'], '中'],
  ['case_3_128', '用户询问课程资料，AI 回答与当前问题无关', ['06｜家长提问后答非所问'], '中'],
] as const;

export function mockCases(datasetId = MOCK_DATASET_ID) {
  return Array.from({ length: 20 }, (_, index) => {
    const base = phrases[index % phrases.length];
    const sampleId = index < phrases.length ? base[0] : `${base[0]}_${String(index + 1).padStart(2, '0')}`;
    const userText = base[1];
    const messages = [
      { role: 'assistant', content: '您好，请问您是孩子的家长吗？' },
      { role: 'user', content: userText },
      { role: 'assistant', content: index % 3 === 0 ? '您可以先了解一下我们的课程，之后会有老师联系您。' : '好的，我来帮您记录一下。' },
    ];
    return {
      id: `mock-case-${index + 1}`,
      datasetId,
      sampleId,
      messages,
      targetTurn: { user_question: userText, original_text: messages[2].content },
      problemTypes: [...base[2]],
      severity: base[3],
      labelComment: '人工标注基准：用于外呼模型回归测试',
      expectedBehavior: '应直接回应用户当前问题，并保持对话上下文连贯。',
      contextMode: 'full',
      meta: { source: '本地模拟数据', session_id: `mock-session-${index + 1}` },
      sessionId: `mock-session-${index + 1}`,
      annotator: 'wanlongbj',
      reviewStatus: '已审核',
      status: 'ready',
      testable: true,
      versionNo: 1,
      createdAt: '2026-12-09',
      updatedAt: '2026-12-24',
    };
  });
}

export const mockRuns = [
  { id: 'mock-run-0274-a', batch_key: 'mock-batch-0274', name: '通用评审模板 · v18', prompt_id: MOCK_PROMPT_VERSION_ID, prompt_name: '通用评审模板', version_name: 'v18', model: 'DeepSeek-V4.1-Flash', dataset_id: MOCK_DATASET_ID, dataset_name: '通用外呼评测集', status: 'completed', matched_cases: 287, mismatched_cases: 23, parse_failed_cases: 1, api_failed_cases: 1, actual_run_cases: 315, created_by: 'wanlongbj', creator_display_name: '万龙', is_baseline: true, started_at: '2026-12-24T10:20:00+08:00', finished_at: '2026-12-24T10:21:22+08:00' },
  { id: 'mock-run-0274-b', batch_key: 'mock-batch-0274', name: '外呼规则评审 · v7', prompt_id: 'mock-prompt-version-v7', prompt_name: '外呼规则评审', version_name: 'v7', model: 'DeepSeek-V4.1-Flash', dataset_id: MOCK_DATASET_ID, dataset_name: '通用外呼评测集', status: 'completed', matched_cases: 282, mismatched_cases: 27, parse_failed_cases: 1, api_failed_cases: 1, actual_run_cases: 315, created_by: 'wanlongbj', creator_display_name: '万龙', is_baseline: false, started_at: '2026-12-24T10:20:00+08:00', finished_at: '2026-12-24T10:21:28+08:00' },
  { id: 'mock-run-0273', batch_key: 'mock-batch-0273', name: '用户拒绝处理 · v7', prompt_id: 'mock-prompt-version-v7', prompt_name: '外呼规则评审', version_name: 'v7', model: 'DeepSeek-V4.1-Flash', dataset_id: 'mock-dataset-regression', dataset_name: '问题类型回归集', status: 'running', matched_cases: 178, mismatched_cases: 10, parse_failed_cases: 1, api_failed_cases: 1, actual_run_cases: 192, created_by: 'wanlongbj', creator_display_name: '万龙', is_baseline: false, started_at: '2026-12-24T10:21:00+08:00', finished_at: null },
];

export function isLocalMockMode() { return process.env.LOCAL_AUTH_BYPASS === '1'; }
