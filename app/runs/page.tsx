import { redirect } from 'next/navigation';

// 「运行结果」已合并进「结果汇总」（/analytics）。此路由保留并重定向，
// 保留 ?datasetId= 等查询参数，兼容工作台 / Dataset 页面的历史跳转。
export default async function RunsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const qs = new URLSearchParams();
  const datasetId = params.datasetId;
  if (typeof datasetId === 'string' && datasetId) qs.set('datasetId', datasetId);
  const query = qs.toString();
  redirect(query ? `/analytics?${query}` : '/analytics');
}
