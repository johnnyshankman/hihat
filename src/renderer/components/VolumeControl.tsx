import { memo } from 'react';
import { IconButton, Slider, Tooltip } from '@mui/material';
import { VolumeDown, VolumeOff, VolumeUp } from '@mui/icons-material';
import { useSettingsAndPlaybackStore } from '../stores';
import { useSettings } from '../queries';
import useSliderDraft from '../hooks/useSliderDraft';
import { playerSliderSx } from '../styles/sliderStyles';

/**
 * The player bar's volume slider and mute button. Its own component so that
 * dragging re-renders only this, not the player around it; memoized so the
 * player's position updates don't re-render it either.
 */
function VolumeControl() {
  const savedVolume = useSettings().data?.volume ?? 1.0;
  const previewVolume = useSettingsAndPlaybackStore(
    (state) => state.previewVolume,
  );
  const setVolume = useSettingsAndPlaybackStore((state) => state.setVolume);
  const toggleMute = useSettingsAndPlaybackStore((state) => state.toggleMute);
  const slider = useSliderDraft(savedVolume, {
    onCommit: setVolume,
    onPreview: previewVolume,
  });

  const muted = slider.value === 0;
  let VolumeIcon = VolumeUp;
  if (muted) VolumeIcon = VolumeOff;
  else if (slider.value < 0.5) VolumeIcon = VolumeDown;

  return (
    <>
      <Slider
        aria-label="Volume"
        data-testid="volume-slider"
        getAriaValueText={(value) => `${Math.round(value * 100)}%`}
        max={1}
        onChange={slider.onChange}
        onChangeCommitted={slider.onChangeCommitted}
        size="small"
        step={0.01}
        sx={{
          // First to go when there's no room, e.g. zoomed in. Muting and the
          // volume shortcuts still work.
          display: { xs: 'none', sm: 'inline-block' },
          width: 120,
          maxWidth: '100%',
          minWidth: 40,
          flexShrink: 1,
          ...playerSliderSx,
        }}
        value={slider.value}
      />
      <Tooltip arrow placement="bottom" title={muted ? 'Unmute' : 'Mute'}>
        <IconButton
          aria-label={muted ? 'Unmute' : 'Mute'}
          data-testid="volume-mute-toggle"
          onClick={toggleMute}
          size="small"
          sx={{
            color: muted ? 'text.primary' : 'text.secondary',
            '&:hover': {
              color: 'text.primary',
            },
            flexShrink: 0,
          }}
        >
          <VolumeIcon sx={{ fontSize: 20 }} />
        </IconButton>
      </Tooltip>
    </>
  );
}

export default memo(VolumeControl);
