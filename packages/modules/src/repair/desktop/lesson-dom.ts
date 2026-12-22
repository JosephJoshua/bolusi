/** The controls of the PC's screens as a lesson sees them, read off the page itself. */
import { matchesTarget, type LessonScreen } from '../lesson.js';
import { LESSON_READ_ID, type LessonRect, type WalkControl } from '../lesson-walk.js';

/** How long a typed answer rests before the lesson moves on from it. */
const TYPED_REST_MS = 1_800;

type Typed = HTMLInputElement | HTMLTextAreaElement;

const isTyped = (element: Element): element is Typed =>
  element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement;

/** The top and bottom of what of an element its scrollers and the window show; crossed when nothing is. */
function shownOf(element: Element): { readonly top: number; readonly bottom: number } {
  let { top, bottom } = element.getBoundingClientRect();
  for (let above = element.parentElement; above !== null; above = above.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(above).overflowY)) continue;
    const area = above.getBoundingClientRect();
    top = Math.max(top, area.top);
    bottom = Math.min(bottom, area.bottom);
  }
  return { top: Math.max(top, 0), bottom: Math.min(bottom, window.innerHeight) };
}

/** What of a control is in sight, or all of it while none is: it is still to be scrolled to. */
function boxOf(element: Element): LessonRect | null {
  const { left: x, top: y, width, height } = element.getBoundingClientRect();
  if (width === 0 || height === 0) return null;
  const { top, bottom } = shownOf(element);
  return bottom <= top ? { x, y, width, height } : { x, y: top, width, height: bottom - top };
}

/** Whether a row that scrolls sideways hides part of it. */
function cutAcross(element: Element): boolean {
  const { left, right } = element.getBoundingClientRect();
  for (let above = element.parentElement; above !== null; above = above.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(above).overflowX)) continue;
    const area = above.getBoundingClientRect();
    if (left < area.left - 1 || right > area.right + 1) return true;
  }
  return false;
}

function reveal(element: Element): void {
  const { top, bottom } = shownOf(element);
  const cut = bottom - top < element.getBoundingClientRect().height - 1;
  const across = cutAcross(element);
  if (cut || across) {
    element.scrollIntoView({
      block: cut ? 'center' : 'nearest',
      inline: across ? 'center' : 'nearest',
      behavior: 'smooth',
    });
  }
}

/** A copy of a control's picture where it shows no words, as the sidebar down to icons does. */
export function pictureOf(id: string): Node | null {
  const element = document.querySelector(`[data-testid="${id}"]`);
  const button = element?.closest('button[aria-label]') ?? null;
  const words = [...(button?.childNodes ?? [])].filter((node) => !(node instanceof SVGElement));
  // A count over the icon is no name.
  if (button === null || words.some((node) => /\p{L}/u.test(node.textContent ?? ''))) return null;
  return button.querySelector('svg')?.cloneNode(true) ?? null;
}

/** Reads the lesson's controls off the page, each time it is asked. */
export function lessonControls(screens: readonly LessonScreen[]): () => readonly WalkControl[] {
  const targets = [
    LESSON_READ_ID,
    ...screens.flatMap(({ on, steps }) => [
      on,
      ...steps.flatMap(({ target, or }) => [...[target].flat(), ...(or === undefined ? [] : [or])]),
    ]),
  ];
  /** What a field held at the last look, and since when. */
  const typed = new WeakMap<Element, { readonly value: string; readonly since: number }>();
  /** Fields once answered: they stay so while they are added to, so the hand does not go back and forth. */
  const rested = new WeakSet<Element>();
  const answered = (field: Typed): boolean => {
    const before = typed.get(field);
    if (before?.value !== field.value) {
      // What a page fills in by itself needs no rest.
      const since = before === undefined ? -TYPED_REST_MS : performance.now();
      typed.set(field, { value: field.value, since });
    }
    if (field.value.trim() === '') rested.delete(field);
    else if (
      document.activeElement !== field ||
      performance.now() - typed.get(field)!.since >= TYPED_REST_MS
    ) {
      rested.add(field);
    }
    return rested.has(field);
  };
  return () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid]')].flatMap((element) => {
      const id = element.dataset['testid']!;
      // A page behind a dialog is hidden from whoever is helped, so from the lesson too.
      if (
        !targets.some((target) => matchesTarget(target, id)) ||
        element.closest('[aria-hidden="true"], [inert]') !== null
      ) {
        return [];
      }
      const field = isTyped(element);
      const changes = /^(.*)\.(?:increase|decrease)$/.exec(id)?.[1];
      const number =
        changes === undefined
          ? null
          : document.querySelector<HTMLInputElement>(`input[data-testid="${changes}"]`);
      const value = field ? element.value : (number?.value ?? null);
      return [
        {
          id,
          value,
          filled: field
            ? answered(element)
            : number !== null ||
              element.dataset['filled'] === 'true' ||
              element.getAttribute('aria-pressed') === 'true' ||
              element.getAttribute('aria-checked') === 'true',
          ready: !element.matches(':disabled, [aria-disabled="true"], [readonly]'),
          field,
          plain: element.matches('p, span, dd'),
          measure: () => Promise.resolve(boxOf(element)),
          reveal: () => reveal(element),
        },
      ];
    });
}
