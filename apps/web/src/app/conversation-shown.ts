/** The chat on screen, by its id; null for none, and for one kept under another page or the lock. */
export function conversationShown(): string | null {
  const open = document.querySelector<HTMLElement>('[data-conversation]');
  return open === null || open.getClientRects().length === 0
    ? null
    : (open.dataset['conversation'] ?? null);
}
