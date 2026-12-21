import { useActionRunner, useCapture, useSubmitAfterCapture } from '@bolusi/modules/screen-kit';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(cleanup);

/** A step with one photo, stored when `stored` resolves, and its own button. */
function Step({
  stored,
  save,
}: {
  readonly stored: Promise<string | null>;
  readonly save: (photo: string | null) => Promise<void>;
}): React.JSX.Element {
  const runner = useActionRunner();
  const media = useCapture(runner);
  const [photo, setPhoto] = useState<string | null>(null);
  const saving = useSubmitAfterCapture(media, () => void runner.run(() => save(photo)));
  return (
    <>
      <button onClick={() => void media.capture(() => stored, setPhoto)}>photo</button>
      <button onClick={saving.submit} aria-busy={saving.busy}>
        save
      </button>
    </>
  );
}

function open(): {
  readonly save: ReturnType<typeof vi.fn<(photo: string | null) => Promise<void>>>;
  readonly store: (photo: string | null) => Promise<void>;
} {
  let resolve!: (photo: string | null) => void;
  const stored = new Promise<string | null>((done) => (resolve = done));
  const save = vi.fn<(photo: string | null) => Promise<void>>(() => Promise.resolve());
  render(<Step stored={stored} save={save} />);
  return {
    save,
    store: async (photo) => {
      await act(async () => {
        resolve(photo);
        await stored;
      });
    },
  };
}

const press = (name: string): boolean => fireEvent.click(screen.getByRole('button', { name }));

it('a save pressed while the last photo is still being stored runs once, with that photo', async () => {
  const { save, store } = open();
  press('photo');
  expect(screen.getByRole('button', { name: 'save' }).getAttribute('aria-busy')).toBe('false');
  press('save');
  press('save');
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'save' }).getAttribute('aria-busy')).toBe('true');
  await store('photo-6');
  expect(save.mock.calls).toEqual([['photo-6']]);
  expect(screen.getByRole('button', { name: 'save' }).getAttribute('aria-busy')).toBe('false');
});

it('storing a photo saves nothing by itself', async () => {
  const { save, store } = open();
  press('photo');
  await store('photo-1');
  expect(save).not.toHaveBeenCalled();
  press('save');
  expect(save.mock.calls).toEqual([['photo-1']]);
  await act(() => Promise.resolve());
});
