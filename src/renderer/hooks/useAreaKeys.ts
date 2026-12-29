import { useEffect } from 'react';

/** The parts of the window F6 goes through, and where to start in each. */
const AREAS = [
  { area: '[data-testid="sidebar"]', start: '[aria-current="page"]' },
  { area: 'main', start: '[role="grid"][tabindex="0"]' },
  {
    area: '[data-testid="player"]',
    start: '[data-testid="play-pause-button"]',
  },
];

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), [tabindex="0"]:not([aria-disabled="true"])';

const canFocus = (element: HTMLElement) =>
  element.matches(FOCUSABLE) &&
  // The sidebar stays in the page while it's closed.
  element.checkVisibility({ visibilityProperty: true });

/** Whether any of it shows. Albums off screen are rendered too. */
const isOnScreen = (element: HTMLElement, area: HTMLElement) => {
  const { bottom, top } = element.getBoundingClientRect();
  const bounds = area.getBoundingClientRect();
  return bottom > bounds.top && top < bounds.bottom;
};

/**
 * F6 and Shift+F6 move between the sidebar, the music and the player, so
 * nobody has to Tab past every album to reach the player. The player always
 * starts at Play/Pause; the others take the focus back to where it last was.
 */
export default function useAreaKeys(): void {
  useEffect(() => {
    const lastFocused = new Map<Element, HTMLElement>();

    const handleFocusIn = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLElement)) return;
      const area = target.closest('[data-testid="sidebar"], main');
      if (area) lastFocused.set(area, target);
    };

    /** Where focus goes in an area, or undefined if it can't take any. */
    const findTarget = ({ area: selector, start }: (typeof AREAS)[number]) => {
      const area = document.querySelector<HTMLElement>(selector);
      if (!area) return undefined;
      const last = lastFocused.get(area);
      if (last && area.contains(last) && canFocus(last)) return last;
      const find = (s: string) =>
        Array.from(area.querySelectorAll<HTMLElement>(s)).find(
          (element) => canFocus(element) && isOnScreen(element, area),
        );
      return find(start) ?? find(FOCUSABLE);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'F6' || e.metaKey || e.ctrlKey || e.altKey) return;
      // Not behind an open dialog or menu.
      if (document.querySelector('.MuiModal-root:not([aria-hidden="true"])'))
        return;
      e.preventDefault();
      const order = e.shiftKey ? [...AREAS].reverse() : AREAS;
      const current = order.findIndex(({ area }) =>
        document.activeElement?.closest(area),
      );
      const target = [
        ...order.slice(current + 1),
        ...order.slice(0, Math.max(current, 0)),
      ]
        .map(findTarget)
        .find(Boolean);
      target?.focus();
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);
}
