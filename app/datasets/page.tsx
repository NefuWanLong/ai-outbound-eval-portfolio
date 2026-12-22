import { redirect } from 'next/navigation';

export default function LegacyDatasetsPage() {
  redirect('/workbench/datasets');
}
