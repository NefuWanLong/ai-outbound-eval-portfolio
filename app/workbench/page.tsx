import Tasks from './Tasks';
import Results from './Results';

export default async function Workbench({searchParams}: {searchParams: Promise<{tab?: string}>}) {
  return (await searchParams).tab === 'results' ? <Results /> : <Tasks />;
}
