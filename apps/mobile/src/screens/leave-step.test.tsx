// A step holding typed work asks before any way out of it drops the work: its own back, and what the
// shell asks for a hardware back or a jump elsewhere (screen-kit/screens/leave-step.tsx).
import { leaveStep, Shown } from '@bolusi/modules/screen-kit/screens/leave-step';
import { FlowScreen } from '@bolusi/modules/screen-kit/screens/views';
import { t } from '@bolusi/i18n';
import { act } from 'react';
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

/** What the shell does on a hardware back; whether it went at once. */
function press(): () => boolean {
  let left = false;
  act(() => leaveStep(() => (left = true)));
  return () => left;
}

describe('leaving a step', () => {
  test('a form as it opened is left at once, from the header and by hardware back', () => {
    let backs = 0;
    const screen = render(step(false, () => (backs += 1)));
    fire(screen.get('step.back'), 'onPress');
    expect(backs).toBe(1);
    expect(press()()).toBe(true);
    expect(asks(screen)).toBe(false);
    screen.unmount();
  });

  test('typed work asks on both backs, and leaves only once the person says so', () => {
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
});
