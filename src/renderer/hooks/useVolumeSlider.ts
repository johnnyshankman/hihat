import { useState } from 'react';
import type { SliderProps } from '@mui/material';

/**
 * MUI Slider props for a volume control. While dragging, the slider follows
 * its own local value, so the thumb never waits on the app, and every step
 * goes to `onPreview` (make it audible, nothing more). Letting go calls
 * `onCommit` once, to save it.
 */
export default function useVolumeSlider(
  volume: number,
  onPreview: (volume: number) => void,
  onCommit: (volume: number) => void,
) {
  const [draft, setDraft] = useState<number | null>(null);
  return {
    value: draft ?? volume,
    onChange: (_event, value) => {
      setDraft(value as number);
      onPreview(value as number);
    },
    onChangeCommitted: (_event, value) => {
      onCommit(value as number);
      setDraft(null);
    },
  } satisfies SliderProps;
}
