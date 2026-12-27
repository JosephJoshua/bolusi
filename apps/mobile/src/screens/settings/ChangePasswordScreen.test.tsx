// Changing the account password: a short or mistyped new one is never sent, a wrong current one is
// said under its field, and only the server's yes shows it as changed.
import { PasswordChangeError } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';

import { ChangePasswordScreen } from './ChangePasswordScreen.js';

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function mount(onChange: (current: string, next: string) => Promise<void>) {
  const onClose = vi.fn();
  const screen = render(<ChangePasswordScreen onChange={onChange} onClose={onClose} />);
  return {
    screen,
    onClose,
    press: (testID: string) => fire(screen.get(testID), 'onPress'),
    type: (field: 'current' | 'next' | 'repeat', text: string) =>
      fire(screen.get(`change-password-${field}.field`), 'onChangeText', text),
    texts: () => textsIn(screen.get('change-password-screen')),
  };
}

describe('ChangePasswordScreen', () => {
  test('sends the current and new password, then says it changed', async () => {
    const onChange = vi.fn(() => Promise.resolve());
    const { screen, press, type, onClose } = mount(onChange);
    type('current', 'sandi-lama-2025');
    type('next', 'kata sandi baru saya');
    type('repeat', 'kata sandi baru saya');
    press('change-password-save');
    await flush();
    expect(onChange).toHaveBeenCalledWith('sandi-lama-2025', 'kata sandi baru saya');
    expect(textsIn(screen.get('change-password-done'))).toContain(t('auth.password.done'));
    press('change-password-done-action');
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('back asks before dropping what was typed', () => {
    const { press, type, onClose } = mount(() => Promise.resolve());
    type('current', 'sandi-lama-2025');
    press('change-password-screen.back');
    expect(onClose).not.toHaveBeenCalled();
    press('change-password.discard.confirm');
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('a short or mistyped new password says so and sends nothing', () => {
    const onChange = vi.fn(() => Promise.resolve());
    const { press, type, texts } = mount(onChange);
    type('current', 'sandi-lama-2025');
    type('next', 'pendek');
    type('repeat', 'lain');
    press('change-password-save');
    expect(texts()).toContain(t('auth.password.problem.tooShort'));
    expect(texts()).toContain(t('auth.password.problem.mismatch'));
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a wrong current password is said under its field and the form stays', async () => {
    const onChange = vi.fn(() => Promise.reject(new PasswordChangeError('wrongPassword')));
    const { screen, press, type, texts } = mount(onChange);
    type('current', 'sandi-lama-salah');
    type('next', 'kata sandi baru saya');
    type('repeat', 'kata sandi baru saya');
    press('change-password-save');
    await flush();
    expect(texts()).toContain(t('auth.password.failure.wrongPassword'));
    expect(screen.query('change-password-failure')).toBeNull();
    expect(screen.query('change-password-done')).toBeNull();
  });

  test('offline keeps the form and says the internet is needed', async () => {
    const onChange = vi.fn(() => Promise.reject(new PasswordChangeError('offline')));
    const { screen, press, type } = mount(onChange);
    type('current', 'sandi-lama-2025');
    type('next', 'kata sandi baru saya');
    type('repeat', 'kata sandi baru saya');
    press('change-password-save');
    await flush();
    expect(textsIn(screen.get('change-password-failure'))).toContain(
      t('auth.password.failure.offline'),
    );
  });
});
