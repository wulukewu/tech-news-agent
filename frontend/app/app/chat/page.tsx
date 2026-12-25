'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { ChatShell } from '@/components/chat/ChatShell';

function ChatPageContent() {
  const searchParams = useSearchParams();

  return (
    <ChatShell
      initialId={null}
      initialArticleId={searchParams.get('articleId')}
      initialArticleTitle={searchParams.get('articleTitle')}
    />
  );
}

export default function ChatNewPage() {
  return (
    <Suspense fallback={<ChatShell initialId={null} />}>
      <ChatPageContent />
    </Suspense>
  );
}
