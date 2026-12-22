import { redirect } from 'next/navigation';

export default async function Workbench({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  redirect(tab === 'results' ? '/workbench/results' : '/workbench/tasks');
}
