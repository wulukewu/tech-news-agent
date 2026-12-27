const key = (userId: string) => `today-shown:${userId}`;
const KEEP_DAYS = 7;

const day = (time = Date.now()) => new Date(time).toLocaleDateString('sv');

function read(userId: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(key(userId)) ?? '{}');
  } catch {
    return {};
  }
}

/** Articles the Today page showed on an earlier day */
export function seenBefore(userId: string): string[] {
  const today = day();
  return Object.entries(read(userId))
    .filter(([, shown]) => shown < today)
    .map(([id]) => id)
    .slice(-100);
}

/** Remember that these were shown today; the first day counts. */
export function markShown(userId: string, ids: string[]): void {
  const oldest = day(Date.now() - KEEP_DAYS * 86_400_000);
  const kept = Object.entries(read(userId)).filter(([, shown]) => shown >= oldest);
  const shown = {
    ...Object.fromEntries(ids.map((id) => [id, day()])),
    ...Object.fromEntries(kept),
  };
  try {
    localStorage.setItem(key(userId), JSON.stringify(shown));
  } catch {
    // Private mode; the page then shows the same picks again.
  }
}
