import { redirect } from 'next/navigation';

/** Recommendations now live in a tab of the articles page */
export default function RecommendationsPage(): never {
  redirect('/app/articles?tab=recommended');
}
