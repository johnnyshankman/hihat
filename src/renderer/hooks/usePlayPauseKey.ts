import { useEffect } from 'react';
import { isPlayPauseKey } from '../utils/keyboard';

/** Space plays and pauses, except while typing or on a focused button. */
export default function usePlayPauseKey(onPlayPause: () => void): void {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isPlayPauseKey(e)) return;
      e.preventDefault();
      onPlayPause();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onPlayPause]);
}
