import { vi } from 'vitest';

/**
 * Holding a sentence's last two words together (`holdLastWord`) is about how lines wrap, which the
 * doubles do not draw. Screens are read here by the words they were given.
 */
vi.mock('@bolusi/i18n', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  holdLastWord: (text: string) => text,
}));
