import { useEffect } from 'react';
import focusByTestId from '../utils/focusByTestId';

/** Edit > Find (Cmd+F) opens the search field, or returns to it. */
export default function useFindShortcut(
  showSearch: boolean,
  onSearchToggle: () => void,
): void {
  useEffect(
    () =>
      window.electron.ui.onFind(() => {
        // Not behind an open dialog or menu.
        if (document.querySelector('.MuiModal-root:not([aria-hidden="true"])'))
          return;
        if (showSearch) focusByTestId('search-input');
        else onSearchToggle();
      }),
    [showSearch, onSearchToggle],
  );
}
