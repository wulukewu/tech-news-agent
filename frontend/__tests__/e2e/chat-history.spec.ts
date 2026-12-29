import { expect, test } from '@playwright/test';

const threads = [
  { id: 'earlier', title: 'Python', answer: 'Plot the rows.' },
  { id: 'older', title: 'Docker', answer: 'Build in stages.' },
];

for (const width of [390, 1280]) {
  test(`back and forward keep the conversation and the next POST in sync at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem('language', 'en-US');
      localStorage.setItem('auth_token', 'test-reader');
    });
    await page.route('**/api/**', (route) => {
      const { origin, pathname } = new URL(route.request().url());
      if (pathname === '/api/config') {
        return route.fulfill({ json: { appUrl: origin, apiBaseUrl: origin, appName: 'Test' } });
      }
      if (pathname === '/api/auth/me') return route.fulfill({ json: { id: 'reader' } });
      const ok = (data: unknown) => route.fulfill({ json: { success: true, data } });
      if (pathname === '/api/conversations/') return ok(threads);
      for (const { id, title, answer } of threads) {
        const path = `/api/conversations/${id}`;
        if (pathname === path) return ok({ id, title });
        if (pathname === `${path}/messages`) {
          return ok([
            {
              id: `m-${id}`,
              role: 'assistant',
              content: answer,
              created_at: new Date().toISOString(),
            },
          ]);
        }
        if (pathname === `/api/qa/conversations/${id}/continue`) {
          return ok({ conversation_id: id, insights: ['Received'], articles: [] });
        }
      }
      return ok([]);
    });

    await page.goto('/chat');
    const active = async ({ id, title, answer }: (typeof threads)[number]) => {
      await expect(page).toHaveURL(new RegExp(`/chat/${id}$`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect(page.getByRole('log')).toContainText(answer);
    };
    for (const thread of threads) {
      if (width < 768) await page.getByRole('button', { name: 'Expand sidebar' }).click();
      await page.getByRole('button', { name: `Open conversation: ${thread.title}` }).click();
      await active(thread);
    }
    await page.goBack();
    await active(threads[0]);
    await page.goForward();
    await active(threads[1]);
    await page.goBack();
    await active(threads[0]);

    await page.getByRole('textbox', { name: 'Your question' }).fill('Show an example');
    const posted = page.waitForRequest('**/api/qa/conversations/*/continue');
    await page.getByRole('button', { name: 'Send question' }).click();
    expect(new URL((await posted).url()).pathname).toBe('/api/qa/conversations/earlier/continue');
    await expect(page.getByRole('log')).toContainText('Received');
    await page.reload();
    await active(threads[0]);
  });
}
