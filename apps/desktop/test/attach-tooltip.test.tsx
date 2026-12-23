// The button that adds a photo or a file to a question: its name shows on focus and goes with it.
import type { ChatFiles, ChatPhotos } from '@bolusi/modules/screen-kit';
import { initI18n } from '@bolusi/i18n';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, expect, it } from 'vitest';

import { Attach } from '../src/renderer/assistant/QuestionFiles.js';

beforeAll(() => initI18n({ locale: 'id' }));

it('the name of the button goes once the field has the focus again', async () => {
  const photos = { sources: ['file'] } as unknown as ChatPhotos;
  const files = { add: () => undefined } as unknown as ChatFiles;
  render(
    <TooltipProvider>
      <Attach photos={photos} files={files} onAdded={() => undefined} />
      <input aria-label="field" />
    </TooltipProvider>,
  );
  const button = screen.getByTestId('desktop.assistant.photo.add');
  act(() => button.focus());
  expect(screen.queryAllByRole('tooltip')).toHaveLength(1);
  fireEvent.keyDown(button, { key: 'Enter' });
  await screen.findAllByRole('menuitem');
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  act(() => screen.getByLabelText('field').focus());
  expect(screen.queryAllByRole('tooltip')).toHaveLength(0);
});
