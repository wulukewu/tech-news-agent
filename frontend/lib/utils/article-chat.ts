import type { Article } from '@/types/article';

/** Opens the chat ready for questions about this article. */
export function articleChatHref({ id, title }: Pick<Article, 'id' | 'title'>): string {
  return `/app/chat?${new URLSearchParams({ articleId: id, articleTitle: title })}`;
}
