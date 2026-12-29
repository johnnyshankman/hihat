/**
 * Move keyboard focus to a control elsewhere in the app, for when the one that
 * had it is going away. Without this, focus falls back to the top of the page.
 */
export default function focusByTestId(testId: string): void {
  document
    .querySelector<HTMLElement>(`[data-testid="${testId}"]`)
    ?.focus({ preventScroll: true });
}
