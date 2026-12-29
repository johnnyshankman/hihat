/**
 * MiniPlayer Component
 *
 * This component serves as a puppet UI for the main player window.
 * It doesn't implement any playback logic directly, but instead
 * sends IPC messages to the main window to control playback.
 * All state is received from the main process and displayed here.
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Box,
  Typography,
  IconButton,
  Slider,
  Stack,
  Tooltip,
  Popover,
} from '@mui/material';
import {
  PlayArrow,
  Pause,
  VolumeUp,
  VolumeDown,
  VolumeMute,
  MusicNote,
  OpenInFull,
} from '@mui/icons-material';
import MaterialSymbolIcon from './MaterialSymbolIcon';

import type { PlayerPlaybackState } from '../../types/ipc';
import usePlayPauseKey from '../hooks/usePlayPauseKey';
import useSliderDraft from '../hooks/useSliderDraft';
import { formatDuration } from '../utils/formatters';

const playPause = () => window.electron.miniPlayer.playPause();

// Closing the mini player brings the main window forward.
const backToLibrary = () => window.electron.miniPlayer.close();

// Album art placeholder component
function AlbumArtPlaceholder({ paused }: { paused: boolean }) {
  return (
    <Box
      sx={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'linear-gradient(135deg, #1A1A1A, #0A0A0A)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        WebkitAppRegion: 'drag', // Make this area draggable
      }}
    >
      <MusicNote
        sx={{
          color: 'rgba(255, 255, 255, 0.2)',
          width: '30%',
          height: '30%',
          animation: 'pulse 2s infinite ease-in-out',
          animationPlayState: paused ? 'paused' : 'running',
          '@keyframes pulse': {
            '0%, 100%': {
              transform: 'translateY(0)',
            },
            '50%': {
              transform: 'translateY(-10px)',
            },
          },
        }}
      />
      <Typography
        sx={{
          position: 'absolute',
          bottom: '16px',
          left: '16px',
          color: 'rgba(255, 255, 255, 0.5)',
        }}
        variant="caption"
      >
        hihat
      </Typography>
    </Box>
  );
}

export default function MiniPlayer() {
  // State for playback - only used for UI display
  const [currentTrack, setCurrentTrack] = useState<any>(null);
  const [paused, setPaused] = useState(false);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [repeatMode, setRepeatMode] = useState<'off' | 'track' | 'all'>('off');
  const [shuffleMode, setShuffleMode] = useState(false);
  const [canGoNext, setCanGoNext] = useState(false);
  const [albumArt, setAlbumArt] = useState<string | null>(null);
  // Add error state for debugging
  const [error, setError] = useState<string | null>(null);

  // UI state
  const [seekPosition, setSeekPosition] = useState(0);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [volumeAnchorEl, setVolumeAnchorEl] = useState<HTMLElement | null>(
    null,
  );

  // Sync with main player
  useEffect(() => {
    try {
      // Listen for playback state updates from the main process
      const unsubscribeTrack = window.electron.miniPlayer.onTrackChange(
        (track: any) => {
          setCurrentTrack(track);
        },
      );

      const unsubscribeState = window.electron.miniPlayer.onStateChange(
        (state: PlayerPlaybackState) => {
          try {
            setPaused(state.paused);
            setDuration(state.duration);
            setVolume(state.volume);
            setRepeatMode(state.repeatMode);
            setShuffleMode(state.shuffleMode);
            setCanGoNext(state.canGoNext);
          } catch (err) {
            console.error('Error updating state:', err);
            setError(`State update error: ${err}`);
          }
        },
      );

      const unsubscribePosition = window.electron.miniPlayer.onPositionChange(
        (pos: number) => {
          setSeekPosition(pos);
        },
      );

      const unsubscribeAlbumArt = window.electron.miniPlayer.onAlbumArtChange(
        (art: string | null) => {
          setAlbumArt(art);
        },
      );

      // Request initial state immediately when component mounts
      window.electron.miniPlayer.requestState();

      // Set up a periodic state refresh to ensure sync
      const refreshInterval = setInterval(() => {
        try {
          window.electron.miniPlayer.requestState();
        } catch (err) {
          console.error('Error requesting state:', err);
          setError(`Refresh error: ${err}`);
        }
      }, 1000);

      // Cleanup listeners
      return () => {
        unsubscribeTrack();
        unsubscribeState();
        unsubscribePosition();
        unsubscribeAlbumArt();
        clearInterval(refreshInterval);
      };
    } catch (err) {
      console.error('Error in MiniPlayer useEffect:', err);
      setError(`Setup error: ${err}`);
      return () => {}; // Return empty cleanup function
    }
  }, []);

  // Display error if one occurred (only in development)
  if (error) {
    console.error('MiniPlayer error:', error);
  }

  const seekSlider = useSliderDraft(seekPosition, {
    onCommit: (newPosition) => {
      if (!currentTrack) return;
      setSeekPosition(newPosition);
      window.electron.miniPlayer.seek(newPosition);
    },
  });

  // Memoize formatted duration values
  const formattedSeekPosition = useMemo(
    () => formatDuration(seekSlider.value),
    [seekSlider.value],
  );

  // Calculate time left in the song with a negative sign
  const formattedTimeLeft = useMemo(() => {
    const timeLeftMs = duration - seekSlider.value;
    if (timeLeftMs <= 0 || !currentTrack) return '-0:00';
    return `-${formatDuration(timeLeftMs)}`;
  }, [duration, seekSlider.value, currentTrack]);

  usePlayPauseKey(playPause);

  // Escape leaves, unless it's closing the volume popup.
  useEffect(() => {
    if (volumeOpen) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') backToLibrary();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [volumeOpen]);

  // Handlers - all now simply forward commands to the main window
  const handleNextTrack = () => {
    // Simply send the command to the main window
    window.electron.miniPlayer.nextTrack();
  };

  const handlePreviousTrack = () => {
    if (!currentTrack) return;

    // Simply send the command to the main window
    // Let the main window handle the logic for restart vs previous
    if (seekPosition > 3) {
      window.electron.miniPlayer.seek(0);
    } else {
      window.electron.miniPlayer.previousTrack();
    }
  };

  // The main window owns the audio and the saved volume.
  const volumeSlider = useSliderDraft(volume, {
    onCommit: (newVolume) => {
      setVolume(newVolume);
      window.electron.miniPlayer.setVolume({ volume: newVolume, final: true });
    },
    onPreview: (newVolume) =>
      window.electron.miniPlayer.setVolume({ volume: newVolume, final: false }),
  });

  const toggleVolumeControls = (event: React.MouseEvent<HTMLElement>) => {
    setVolumeAnchorEl(volumeOpen ? null : event.currentTarget);
    setVolumeOpen(!volumeOpen);
  };

  const handleVolumeClose = () => {
    setVolumeAnchorEl(null);
    setVolumeOpen(false);
  };

  const toggleRepeatMode = () => {
    // Send the command directly to the main window
    window.electron.miniPlayer.toggleRepeat();
  };

  const toggleShuffleMode = () => {
    // Send the command directly to the main window
    window.electron.miniPlayer.toggleShuffle();
  };

  // Render volume icon based on volume level
  const renderVolumeIcon = () => {
    if (volumeSlider.value === 0) {
      return <VolumeMute />;
    }
    if (volumeSlider.value < 0.5) {
      return <VolumeDown />;
    }
    return <VolumeUp />;
  };

  // Render repeat icon based on repeat mode.
  // Uses MaterialSymbolIcon with wght=500 to match the main Player,
  // and swaps to the *_on filled variants when active.
  const renderRepeatIcon = () => {
    if (repeatMode === 'track') {
      return (
        <MaterialSymbolIcon
          filled
          fontSize="medium"
          icon="repeat_one_on"
          weight={500}
        />
      );
    }
    if (repeatMode === 'all') {
      return (
        <MaterialSymbolIcon
          filled
          fontSize="medium"
          icon="repeat_on"
          weight={500}
        />
      );
    }
    return <MaterialSymbolIcon fontSize="medium" icon="repeat" weight={500} />;
  };

  // Get tooltip text based on repeat mode
  const getRepeatTooltipText = () => {
    switch (repeatMode) {
      case 'off':
        return 'Repeat: Off';
      case 'track':
        return 'Repeat: One Song';
      case 'all':
        return 'Repeat: All';
      default:
        return 'Repeat';
    }
  };

  // Render shuffle icon. Uses MaterialSymbolIcon with wght=500 to
  // match the main Player, and swaps to shuffle_on (FILL=1) when
  // active.
  const renderShuffleIcon = () => {
    if (shuffleMode) {
      return (
        <MaterialSymbolIcon
          filled
          fontSize="medium"
          icon="shuffle_on"
          weight={500}
        />
      );
    }
    return <MaterialSymbolIcon fontSize="medium" icon="shuffle" weight={500} />;
  };

  // Get tooltip text based on shuffle mode
  const getShuffleTooltipText = () => {
    return shuffleMode ? 'Shuffle: On' : 'Shuffle: Off';
  };

  return (
    <Box
      sx={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        padding: 0,
        margin: 0,
        bgcolor: 'black',
        // Artwork is behind everything, so the focus ring is white in both
        // themes, with a dark edge for bright covers.
        '&& .Mui-focusVisible': {
          boxShadow: '0 0 0 5px rgba(0, 0, 0, 0.6)',
          outlineColor: 'white',
        },
      }}
    >
      {/* Full-size Album Art as background - draggable area */}
      <Box
        onDoubleClick={backToLibrary}
        sx={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 0,
          WebkitAppRegion: 'drag', // Make this area draggable
        }}
      >
        {albumArt ? (
          <Tooltip
            placement="top"
            title="Double-click to return to main window"
          >
            <Box
              alt={currentTrack?.album || 'No album'}
              component="img"
              src={albumArt}
              sx={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'center',
                display: 'block',
              }}
            />
          </Tooltip>
        ) : (
          <Tooltip
            placement="top"
            title="Double-click to return to main window"
          >
            <Box sx={{ width: '100%', height: '100%' }}>
              <AlbumArtPlaceholder paused={paused} />
            </Box>
          </Tooltip>
        )}
      </Box>

      {/* The way back to the main window */}
      <Box
        sx={{
          left: 8,
          padding: '2px',
          position: 'absolute',
          top: 8,
          zIndex: 3,
        }}
      >
        <Tooltip placement="bottom" title="Back to library">
          <IconButton
            aria-label="Back to library"
            data-testid="back-to-library"
            onClick={backToLibrary}
            size="small"
            sx={{
              color: 'rgba(255, 255, 255, 0.7)',
              padding: '4px',
              WebkitAppRegion: 'no-drag',
            }}
          >
            <OpenInFull sx={{ fontSize: 20 }} />
          </IconButton>
        </Tooltip>
      </Box>

      {/* Drag indicator and volume control in a single container */}
      <Box
        sx={{
          position: 'absolute',
          top: 8,
          right: 8,
          zIndex: 3,
          display: 'flex',
          alignItems: 'center',
          padding: '2px',
        }}
      >
        <Tooltip placement="bottom" title="Adjust volume">
          <span>
            <IconButton
              aria-expanded={volumeOpen}
              aria-label="Volume"
              onClick={toggleVolumeControls}
              size="small"
              sx={{
                color: 'rgba(255, 255, 255, 0.7)',
                WebkitAppRegion: 'no-drag',
                padding: '4px',
              }}
            >
              {renderVolumeIcon()}
            </IconButton>
          </span>
        </Tooltip>
      </Box>

      {/* Semi-transparent overlay for better text readability - draggable area */}
      <Box
        onDoubleClick={backToLibrary}
        sx={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          background:
            'linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.7) 30%, rgba(0,0,0,0.35) 65%, rgba(0,0,0,0) 100%)',
          height: '55%',
          zIndex: 1,
          WebkitAppRegion: 'drag', // Make this area draggable
        }}
      />

      {/* Content container - positioned above the album art */}
      <Box
        sx={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 2,
          padding: '16px',
          paddingBottom: '20px',
        }}
      >
        {/* Track Info - at the bottom of the image - draggable area */}
        <Box
          onDoubleClick={backToLibrary}
          sx={{
            mb: 2,
            WebkitAppRegion: 'drag', // Make this area draggable
          }}
        >
          <Typography
            noWrap
            sx={{ color: 'white', textShadow: '0px 1px 3px rgba(0,0,0,0.8)' }}
            variant="h6"
          >
            {currentTrack?.title || '---'}
          </Typography>
          <Typography
            noWrap
            sx={{
              color: 'rgba(255,255,255,0.8)',
              textShadow: '0px 1px 2px rgba(0,0,0,0.6)',
            }}
            variant="body2"
          >
            {currentTrack
              ? `${currentTrack.artist} • ${currentTrack.album}`
              : ''}
          </Typography>
        </Box>

        {/* Playback Controls - non-draggable area */}
        <Box sx={{ WebkitAppRegion: 'no-drag' }}>
          {/* Seek slider */}
          <Box
            sx={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              mb: 0.5,
            }}
          >
            <Typography
              sx={{
                mr: 1,
                minWidth: '40px',
                textAlign: 'right',
                color: 'white',
              }}
              variant="caption"
            >
              {formattedSeekPosition}
            </Typography>
            <Slider
              aria-label="Seek"
              disabled={!currentTrack}
              getAriaValueText={(value) =>
                `${formatDuration(value)} of ${formatDuration(duration)}`
              }
              max={duration}
              onChange={seekSlider.onChange}
              onChangeCommitted={seekSlider.onChangeCommitted}
              size="small"
              sx={{
                mx: 0.5,
                color: (theme) => theme.palette.grey[500],
                '& .MuiSlider-thumb': {
                  height: 9,
                  width: 9,
                  '&:hover:not(.Mui-focusVisible)': {
                    boxShadow: '0 0 0 4px rgba(255, 255, 255, 0.08)',
                  },
                  '&.Mui-active': {
                    boxShadow: '0 0 0 6px rgba(255, 255, 255, 0.12)',
                  },
                },
              }}
              value={seekSlider.value}
            />
            <Typography
              sx={{ ml: 1, minWidth: '40px', color: 'white' }}
              variant="caption"
            >
              {formattedTimeLeft}
            </Typography>
          </Box>

          {/* Control buttons */}
          <Stack
            direction="row"
            spacing={0.75}
            sx={{
              alignItems: 'center',
              justifyContent: 'center',
              mb: 0,
              width: '100%',
            }}
          >
            <Tooltip title={getShuffleTooltipText()}>
              <span>
                <IconButton
                  aria-label="Shuffle"
                  aria-pressed={shuffleMode}
                  onClick={toggleShuffleMode}
                  size="medium"
                  sx={{ color: 'white', padding: '4px' }}
                >
                  {renderShuffleIcon()}
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={currentTrack ? 'Previous' : ''}>
              <span>
                <IconButton
                  aria-label="Previous"
                  disabled={!currentTrack}
                  onClick={handlePreviousTrack}
                  size="medium"
                  sx={{ color: 'white', padding: '4px' }}
                >
                  <MaterialSymbolIcon
                    filled
                    fontSize={32}
                    icon="skip_previous"
                    weight={500}
                  />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={paused ? 'Play' : 'Pause'}>
              <span>
                <IconButton
                  aria-label={paused ? 'Play' : 'Pause'}
                  disabled={!currentTrack}
                  onClick={playPause}
                  size="large"
                  sx={{
                    mx: 1,
                    padding: '2px',
                    color: 'white',
                  }}
                >
                  {!paused ? (
                    <Pause data-testid="PauseIcon" fontSize="large" />
                  ) : (
                    <PlayArrow data-testid="PlayArrowIcon" fontSize="large" />
                  )}
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={canGoNext ? 'Next' : ''}>
              <span>
                <IconButton
                  aria-label="Next"
                  disabled={!canGoNext}
                  onClick={handleNextTrack}
                  size="medium"
                  sx={{ color: 'white', padding: '4px' }}
                >
                  <MaterialSymbolIcon
                    filled
                    fontSize={32}
                    icon="skip_next"
                    weight={500}
                  />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={getRepeatTooltipText()}>
              <span>
                <IconButton
                  aria-label={getRepeatTooltipText()}
                  onClick={toggleRepeatMode}
                  size="medium"
                  sx={{ color: 'white', padding: '4px' }}
                >
                  {renderRepeatIcon()}
                </IconButton>
              </span>
            </Tooltip>
          </Stack>

          {/* Volume Popover */}
          <Popover
            anchorEl={volumeAnchorEl}
            anchorOrigin={{
              vertical: 'bottom',
              horizontal: 'center',
            }}
            onClose={handleVolumeClose}
            open={volumeOpen}
            transformOrigin={{
              vertical: 'top',
              horizontal: 'center',
            }}
          >
            <Box
              sx={{
                height: 120,
                width: 40,
                p: 2,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Slider
                aria-label="Volume"
                getAriaValueText={(value) => `${Math.round(value * 100)}%`}
                max={1}
                onChange={volumeSlider.onChange}
                onChangeCommitted={volumeSlider.onChangeCommitted}
                orientation="vertical"
                size="small"
                step={0.01}
                sx={{
                  height: '100%',
                  color: (theme) => theme.palette.primary.main,
                }}
                value={volumeSlider.value}
              />
            </Box>
          </Popover>
        </Box>
      </Box>
    </Box>
  );
}
