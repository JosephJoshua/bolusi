// The pad listens to the whole window. A new pad (the next PIN step) takes keys from the moment it
// shows, so digits typed straight after it appears are never lost to the one it replaced.
import { fireEvent, render, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { describe, expect, test } from 'vitest';

import { PinPad } from './PinPad.js';

function Steps({ onPin }: { readonly onPin: (pin: string) => void }): React.JSX.Element {
  const [step, setStep] = useState(1);
  useEffect(() => {
    // The next step arrives from an answer, not from a key: outside any event handler.
    void Promise.resolve().then(() => setStep(2));
  }, []);
  return (
    <>
      <p data-testid="step">{step}</p>
      <PinPad
        key={step}
        state="entry"
        onComplete={(pin) => onPin(`${String(step)}:${pin}`)}
        label="PIN"
        deleteLabel="Hapus"
      />
    </>
  );
}

describe('PinPad', () => {
  test('a pad takes keys as soon as it shows', async () => {
    const pins: string[] = [];
    const r = render(<Steps onPin={(pin) => pins.push(pin)} />);
    await waitFor(() => expect(r.getByTestId('step').textContent).toBe('2'));
    for (const key of '274816') fireEvent.keyDown(window, { key });
    await waitFor(() => expect(pins).toEqual(['2:274816']));
  });

  test('a scanned barcode is no try at the PIN, and the PIN typed after it is', async () => {
    const pins: string[] = [];
    const r = render(
      <PinPad
        state="entry"
        onComplete={(pin) => pins.push(pin)}
        label="PIN"
        deleteLabel="Hapus"
        testId="pad"
      />,
    );
    for (const key of [...'6941059648208', 'Enter']) fireEvent.keyDown(window, { key });
    expect(r.getByTestId('pad.dots').getAttribute('data-filled')).toBe('0');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(pins).toEqual([]);
    // At a hand's pace the last digit counts at once.
    for (const key of '274816') {
      fireEvent.keyDown(window, { key });
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    expect(pins).toEqual(['274816']);
  });
});
