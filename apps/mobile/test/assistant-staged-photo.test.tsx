// A photo staged for a question to Tanya AI waits with the half-typed words when the person looks at
// another screen, and still counts among the most a question holds.
import { ASK_ATTACHED_MAX } from '@bolusi/schemas';
import { initI18n } from '@bolusi/i18n';
import {
  LeftAsProvider,
  useChat,
  type ChatPhotoParts,
  type ChatState,
} from '@bolusi/modules/screen-kit';
import { act } from 'react';
import { beforeEach, expect, test } from 'vitest';

import { render } from '../../../packages/ui/test/render.js';

beforeEach(() => initI18n({ locale: 'id' }));

test('what was staged is there again, and leaves room for that much less', async () => {
  let taken = 0;
  const parts = {
    capture: () => {
      taken += 1;
      return Promise.resolve({ mediaRef: { mediaId: `m-${String(taken)}` } });
    },
    load: () => new Promise(() => undefined),
    read: () => Promise.resolve({ mimeType: 'image/jpeg', data: 'AAAA' }),
  } as unknown as ChatPhotoParts;
  let chat: ChatState<null> | undefined;
  const Page = () => {
    chat = useChat<null>({
      ask: () => new Promise(() => undefined),
      newId: () => 'id',
      keptOf: () => null,
      rate: () => Promise.resolve(),
      maxLength: 500,
      photoParts: parts,
      photoQuestion: 'Foto apa ini?',
      fileQuestion: 'File apa ini?',
    });
    return null;
  };
  const app = (open: boolean) => (
    <LeftAsProvider personId="u-1">{open ? <Page /> : null}</LeftAsProvider>
  );
  const add = () =>
    act(async () => {
      chat!.photos.add('camera');
      await Promise.resolve();
    });
  const view = render(app(true));
  await add();
  expect(chat!.photos.staged).toHaveLength(1);

  view.rerender(app(false));
  chat = undefined;
  view.rerender(app(true));
  expect(chat!.photos.staged.map((photo) => photo.key)).toEqual(['m-1']);
  for (let i = 0; i < ASK_ATTACHED_MAX + 1; i += 1) await add();
  expect(chat!.photos.staged).toHaveLength(ASK_ATTACHED_MAX);

  act(() => chat!.reset());
  view.rerender(app(false));
  view.rerender(app(true));
  expect(chat!.photos.staged).toEqual([]);
  view.unmount();
});
