import { redirect } from 'next/navigation';

export default async function LegacyResults({searchParams}: {searchParams: Promise<Record<string,string|string[]|undefined>>}) {
  const query = new URLSearchParams({tab:'results'});
  for (const [key,value] of Object.entries(await searchParams)) {
    if (key === 'tab' || value === undefined) continue;
    for (const item of [value].flat()) query.append(key,item);
  }
  redirect(`/workbench?${query}`);
}
