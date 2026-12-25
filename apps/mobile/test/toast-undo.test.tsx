// A Batalkan on its way keeps its toast: moving to another screen or raising another note while the
// reverse is being recorded must not lose what it came to, so a refused reverse is always said.
import { ToastProvider, useToast, useToastScope } from '@bolusi/modules/screen-kit';
import { useShellToast } from '@bolusi/ui';
import { useState } from 'react';
import { Pressable } from 'react-native';
import { describe, expect, test } from 'vitest';

import { ToastHost } from '../src/shell/ToastHost.js';

import { fire, render, settle, type RenderResult } from './repair-support.js';

function Raiser({ undo }: { readonly undo: () => Promise<void> }): React.JSX.Element {
  const show = useToast();
  return (
    <>
      <Pressable
        testID="raise"
        onPress={() => show?.({ message: 'Ditandai cocok.', undo, subjects: ['a'] })}
      />
      <Pressable testID="other" onPress={() => show?.({ message: 'Lain.', subjects: ['b'] })} />
    </>
  );
}

/** Where the shell's screens draw the toasts. */
function Dock(): React.JSX.Element {
  return <>{useShellToast()}</>;
}

function Shell({ undo }: { readonly undo: () => Promise<void> }): React.JSX.Element {
  const [place, setPlace] = useState('checks');
  return (
    <ToastProvider place={place}>
      <ToastHost>
        <Raiser undo={undo} />
        <Pressable testID="move" onPress={() => setPlace('kas')} />
        <Dock />
      </ToastHost>
    </ToastProvider>
  );
}

function Traveller(): React.JSX.Element {
  const [place, setPlace] = useState('start');
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <ToastProvider place={place}>
      <ToastHost>
        <Job onTaken={() => setPlace('repair')} />
        <Page ticketId={opened} />
        <Pressable testID="open" onPress={() => setOpened('ticket-1')} />
        <Pressable testID="leave" onPress={() => setPlace('kas')} />
        <Dock />
      </ToastHost>
    </ToastProvider>
  );
}

function Page({ ticketId }: { readonly ticketId: string | null }): null {
  useToastScope(ticketId);
  return null;
}

function Job({ onTaken }: { readonly onTaken: () => void }): React.JSX.Element {
  const show = useToast();
  return (
    <Pressable
      testID="take"
      onPress={() => {
        show?.({ message: 'Diambil.', undo: () => Promise.resolve(), lands: 'ticket-1' });
        onTaken();
      }}
    />
  );
}

function deferred(): { promise: Promise<void>; reject: (error: unknown) => void } {
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<void>((_, fail) => {
    reject = fail;
  });
  return { promise, reject };
}

async function tap(screen: RenderResult, testID: string): Promise<void> {
  fire(screen.all(testID)[0]!, 'onPress');
  await settle();
}

async function undoToast(screen: RenderResult): Promise<void> {
  fire(screen.all('toast.action')[0]!, 'onPress');
  await settle();
}

const refusal = (): Error => new Error('refused');

describe('a Batalkan under way', () => {
  test('moving to another screen meanwhile still says that it failed', async () => {
    const reverse = deferred();
    const screen = render(<Shell undo={() => reverse.promise} />);
    await tap(screen, 'raise');
    await undoToast(screen);
    await tap(screen, 'move');
    reverse.reject(refusal());
    await settle();
    expect(screen.all('toast.failed')).toHaveLength(1);
  });

  test('another note raised meanwhile does not push it out', async () => {
    const reverse = deferred();
    const screen = render(<Shell undo={() => reverse.promise} />);
    await tap(screen, 'raise');
    await undoToast(screen);
    await tap(screen, 'other');
    await tap(screen, 'other');
    reverse.reject(refusal());
    await settle();
    expect(screen.all('toast.failed')).toHaveLength(1);
  });
});

test('a job taken on Mulai keeps its Batalkan until its own page, and goes when that page is left', async () => {
  const screen = render(<Traveller />);
  await tap(screen, 'take');
  // Another place is on screen, its record not open yet.
  expect(screen.all('toast.action')).not.toHaveLength(0);
  await tap(screen, 'open');
  expect(screen.all('toast.action')).not.toHaveLength(0);
  await tap(screen, 'leave');
  expect(screen.all('toast.action')).toHaveLength(0);
});
