// The camera closes a moment before its photo is stored. A press on the step's button in that
// moment counts: it runs once, with the photo in the form.
import { useActionRunner, useCapture } from '@bolusi/modules/screen-kit';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(cleanup);

function Step({
  take,
  onSubmit,
}: {
  readonly take: () => Promise<string>;
  readonly onSubmit: (photo: string | null) => void;
}): React.JSX.Element {
  const runner = useActionRunner();
  const [photo, setPhoto] = useState<string | null>(null);
  const media = useCapture(runner, () => {
    void runner.run(() => Promise.resolve(onSubmit(photo)));
  });
  return (
    <>
      <button
        onClick={() => {
          void media.capture(take, setPhoto);
        }}
      >
        foto
      </button>
      <button onClick={media.submit} disabled={media.busy}>
        simpan
      </button>
    </>
  );
}

it('keeps a press made while the photo is being stored, and runs it once with the photo', async () => {
  let stored: (photo: string) => void = () => undefined;
  const onSubmit = vi.fn();
  render(<Step take={() => new Promise((resolve) => (stored = resolve))} onSubmit={onSubmit} />);
  fireEvent.click(screen.getByText('foto'));
  const save = screen.getByText('simpan');
  // It does not look busy under the camera.
  expect(save).toHaveProperty('disabled', false);
  fireEvent.click(save);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(save).toHaveProperty('disabled', true);

  await act(async () => stored('foto-1'));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  expect(onSubmit).toHaveBeenCalledWith('foto-1');
  await waitFor(() => expect(save).toHaveProperty('disabled', false));

  await act(async () => {
    fireEvent.click(save);
  });
  expect(onSubmit).toHaveBeenCalledTimes(2);
});
