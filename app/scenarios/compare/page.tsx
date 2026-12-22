import { redirect } from 'next/navigation';

export default function LegacyCompare() {
  redirect('/scenarios?tab=run');
}
