import { useState } from 'react';
import type { SliderProps } from '@mui/material';

interface SliderDraftOptions {
  /** Called once, when the user lets go. Save or seek here. */
  onCommit: (value: number) => void;
  /** Called for every step of a drag. Keep it cheap. */
  onPreview?: (value: number) => void;
}

/**
 * MUI Slider props that keep a drag local: the thumb follows its own value,
 * so it never waits on the app, and the app hears about it on release.
 */
export default function useSliderDraft(
  value: number,
  { onCommit, onPreview }: SliderDraftOptions,
) {
  const [draft, setDraft] = useState<number | null>(null);
  return {
    value: draft ?? value,
    onChange: (_event, next) => {
      setDraft(next as number);
      onPreview?.(next as number);
    },
    onChangeCommitted: (_event, next) => {
      onCommit(next as number);
      setDraft(null);
    },
  } satisfies SliderProps;
}
