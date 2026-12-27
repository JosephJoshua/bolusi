// A step holding typed work asks before any way out of it drops the work: its own back, and what the
// shell asks for a hardware back or a jump elsewhere (screen-kit/screens/leave-step.tsx).
import { leaveStep, Shown } from '@bolusi/modules/screen-kit/screens/leave-step';
import { useDiscardConfirm } from '../../../../packages/modules/src/screen-kit/screens/discard.js';
import { FlowScreen } from '@bolusi/modules/screen-kit/screens/views';
import { t } from '@bolusi/i18n';
import { pressBack } from '@bolusi/ui';
import { act, useState } from 'react';
import { describe, expect, test } from 'vitest';

import { fire, render, type RenderResult } from '../../../../packages/ui/test/render.js';

function step(dirty: boolean, onBack: () => void, shown = true): React.JSX.Element {
  return (
    <Shown when={shown}>
      <FlowScreen
        chrome={{ syncChip: null, avatar: null }}
        title={t('core.action.back')}
        dirty={dirty}
        onBack={onBack}
        busy={false}
        errorCode={null}
        onClearError={() => undefined}
        testID="step"
      >
        {null}
      </FlowScreen>
    </Shown>
  );
}

const asks = (screen: RenderResult): boolean => screen.query('step.discard.sheet') !== null;

/** What the shell does on a jump elsewhere; whether it went at once. */
function press(): () => boolean {
  let left = false;
  act(() => leaveStep(() => (left = true)));
  return () => left;
}

describe('leaving a step', () => {
  test('a form as it opened is left at once, from the header and by a jump elsewhere', () => {
    let backs = 0;
    const screen = render(step(false, () => (backs += 1)));
    fire(screen.get('step.back'), 'onPress');
    expect(backs).toBe(1);
    expect(press()()).toBe(true);
    expect(asks(screen)).toBe(false);
    screen.unmount();
  });

  test('typed work asks either way, and leaves only once the person says so', () => {
    let backs = 0;
    const screen = render(step(true, () => (backs += 1)));
    fire(screen.get('step.back'), 'onPress');
    expect([backs, asks(screen)]).toEqual([0, true]);
    fire(screen.get('step.discard.cancel'), 'onPress');
    expect(asks(screen)).toBe(false);

    const left = press();
    expect([left(), asks(screen)]).toEqual([false, true]);
    fire(screen.get('step.discard.confirm'), 'onPress');
    expect(left()).toBe(true);
    screen.unmount();
  });

  test('a step under another tab does not hold back the one in view', () => {
    const screen = render(step(true, () => undefined, false));
    expect(press()()).toBe(true);
    screen.rerender(step(true, () => undefined, true));
    expect(press()()).toBe(false);
    screen.unmount();
    expect(press()()).toBe(true);
  });

  test('hardware back presses the header back of the step in view', () => {
    let backs = 0;
    const screen = render(step(true, () => (backs += 1)));
    act(() => void pressBack());
    expect([backs, asks(screen)]).toEqual([0, true]);
    fire(screen.get('step.discard.confirm'), 'onPress');
    expect(backs).toBe(1);
    screen.unmount();
    expect(pressBack()).toBe(false);
  });

  test('a picker over a form closes to it, and the form asks before a jump elsewhere', async () => {
    const screen = render(<FormWithPicker over={false} />);
    act(() => void pressBack());
    expect([screen.query('picker'), screen.query('step') !== null]).toEqual([null, true]);
    screen.unmount();

    const again = render(<FormWithPicker over={false} />);
    let left = false;
    await act(async () => leaveStep(() => (left = true)));
    expect([again.query('picker'), asks(again), left]).toEqual([null, true, false]);
    fire(again.get('step.discard.confirm'), 'onPress');
    expect(left).toBe(true);
    again.unmount();
  });

  test('a half-filled step over a form asks once for itself, then the form for its own', async () => {
    const screen = render(<FormWithPicker over />);
    let left = false;
    act(() => leaveStep(() => (left = true)));
    expect(screen.query('picker.discard.sheet')).not.toBeNull();
    await act(async () => screen.get('picker.discard.confirm').props['onPress']());
    expect([screen.query('picker'), asks(screen), left]).toEqual([null, true, false]);
    fire(screen.get('step.discard.confirm'), 'onPress');
    expect(left).toBe(true);
    screen.unmount();
  });
});

/** A half-filled form with a step open in its place; with `over`, one that asks by itself. */
function FormWithPicker({ over }: { readonly over: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(true);
  const close = (): void => setOpen(false);
  if (!open) return step(true, () => undefined);
  return <OverStep dirty={over} onDone={close} />;
}

function OverStep(props: {
  readonly dirty: boolean;
  readonly onDone: () => void;
}): React.JSX.Element {
  const discard = useDiscardConfirm({
    dirty: props.dirty,
    copy: { title: 'a', message: 'b', confirm: 'c', keep: 'd' },
    testID: 'picker',
  });
  return (
    <FlowScreen
      chrome={{ syncChip: null, avatar: null }}
      title={t('core.action.back')}
      dirty="asks"
      over
      onBack={() => discard.requestLeave(props.onDone)}
      overlay={discard.overlay ?? undefined}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID="picker"
    >
      {null}
    </FlowScreen>
  );
}
