import { useState, useEffect, useRef } from 'react';
import {
  Box,
  ButtonBase,
  Typography,
  IconButton,
  Paper,
  Stack,
  Tooltip,
  useMediaQuery,
} from '@mui/material';
import { PlayArrow, Pause, Speaker } from '@mui/icons-material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import MusicNoteIcon from '@mui/icons-material/MusicNote';
import MaterialSymbolIcon from './MaterialSymbolIcon';
import {
  useSettingsAndPlaybackStore,
  useUIStore,
  useLibraryStore,
} from '../stores';
import { getSettingsSnapshot, usePlaylists, useSettings } from '../queries';
import { getFilteredAndSortedTrackIds } from '../utils/trackSelectionUtils';
import PositionDisplay from './PositionDisplay';
import AudioOutputPopover from './AudioOutputPopover';
import ScrollingText, { useOverflow } from './ScrollingText';
import VolumeControl from './VolumeControl';
import {
  mutedIconButtonSx,
  toggleIconButtonSx,
} from '../styles/iconButtonStyles';
import { fadeIn, hoverTransition } from '../styles/motion';
import usePlayPauseKey from '../hooks/usePlayPauseKey';
import silenceAudio from '../assets/silence.mp3';

// Stable identity, so the key listener is only added once.
const togglePlayback = () => {
  const { currentTrack, paused, setPaused } =
    useSettingsAndPlaybackStore.getState();
  if (currentTrack) setPaused(!paused);
};

// Album art placeholder component
function AlbumArtPlaceholder() {
  const paused = useSettingsAndPlaybackStore((state) => state.paused);
  return (
    <Box
      sx={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: 'linear-gradient(to right, #1A1A1A, #121212, #0A0A0A)',
        borderRadius: '4px',
        boxShadow: 3,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <MusicNoteIcon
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
          bottom: '8px',
          left: '8px',
          color: 'rgba(255, 255, 255, 0.5)',
        }}
        variant="caption"
      >
        hihat
      </Typography>
    </Box>
  );
}

function AlbumArtLayer({ alt, src }: { alt: string; src: string | null }) {
  return src ? (
    <Box
      alt={alt}
      component="img"
      src={src}
      sx={{
        width: '100%',
        height: '100%',
        aspectRatio: '1/1',
        objectFit: 'cover',
        display: 'block',
      }}
    />
  ) : (
    <AlbumArtPlaceholder />
  );
}

/**
 * Crossfades album art between tracks: the new art (or the placeholder)
 * fades in on top of the previous art instead of hard-swapping.
 */
function AlbumArtCrossfade({ alt, src }: { alt: string; src: string | null }) {
  const [layers, setLayers] = useState<{
    current: string | null;
    previous: string | null | undefined;
  }>({ current: src, previous: undefined });
  if (layers.current !== src) {
    setLayers({ current: src, previous: layers.current });
  }

  return (
    <Box sx={{ position: 'relative', width: '100%', height: '100%' }}>
      {layers.previous !== undefined && (
        <Box aria-hidden sx={{ position: 'absolute', inset: 0 }}>
          <AlbumArtLayer alt="" src={layers.previous} />
        </Box>
      )}
      <Box
        key={layers.current ?? 'placeholder'}
        data-testid="album-art"
        sx={{
          position: 'absolute',
          inset: 0,
          animation: fadeIn('base'),
        }}
      >
        <AlbumArtLayer alt={alt} src={layers.current} />
      </Box>
    </Box>
  );
}

export default function Player() {
  // Use selective state from the playback store to prevent unnecessary re-renders
  const currentTrack = useSettingsAndPlaybackStore(
    (state) => state.currentTrack,
  );
  const paused = useSettingsAndPlaybackStore((state) => state.paused);
  const position = useSettingsAndPlaybackStore((state) => state.position);
  const duration = useSettingsAndPlaybackStore((state) => state.duration);
  // Only to keep the mini player in sync; VolumeControl owns the slider.
  const volume = useSettings().data?.volume ?? 1.0;
  const playbackSource = useSettingsAndPlaybackStore(
    (state) => state.playbackSource,
  );
  const playbackSourcePlaylistId = useSettingsAndPlaybackStore(
    (state) => state.playbackSourcePlaylistId,
  );
  const { data: playlists } = usePlaylists();
  // The playlist the song is playing from. None if it's playing from the
  // library, or if the playlist or the song's place in it is gone since; the
  // library still has the song then.
  const sourcePlaylist =
    playbackSource === 'playlist'
      ? playlists?.find(
          (p) =>
            p.id === playbackSourcePlaylistId &&
            currentTrack !== null &&
            p.trackIds.includes(currentTrack.id),
        )
      : undefined;
  const repeatMode = useSettingsAndPlaybackStore((state) => state.repeatMode);
  const shuffleMode = useSettingsAndPlaybackStore((state) => state.shuffleMode);
  const canGoNext = useSettingsAndPlaybackStore((state) => state.canGoNext);

  // Get actions from the store
  const setPaused = useSettingsAndPlaybackStore((state) => state.setPaused);
  const skipToNextTrack = useSettingsAndPlaybackStore(
    (state) => state.skipToNextTrack,
  );
  const skipToPreviousTrack = useSettingsAndPlaybackStore(
    (state) => state.skipToPreviousTrack,
  );
  const seekToPosition = useSettingsAndPlaybackStore(
    (state) => state.seekToPosition,
  );
  const toggleRepeatMode = useSettingsAndPlaybackStore(
    (state) => state.toggleRepeatMode,
  );
  const toggleShuffleMode = useSettingsAndPlaybackStore(
    (state) => state.toggleShuffleMode,
  );
  const setSilentAudioRef = useSettingsAndPlaybackStore(
    (state) => state.setSilentAudioRef,
  );

  // Reference to the silent audio element
  const audioRef = useRef<HTMLAudioElement>(null);

  // Set up the silent audio ref in the playback store
  useEffect(() => {
    if (audioRef.current) {
      setSilentAudioRef(audioRef.current);
    }

    return () => {
      // Clean up the reference when the component unmounts
      setSilentAudioRef(null);
    };
  }, [setSilentAudioRef]);

  // local state
  const [albumArt, setAlbumArt] = useState<string | null>(null);
  const [outputAnchorEl, setOutputAnchorEl] = useState<HTMLElement | null>(
    null,
  );
  const title = currentTrack?.title ?? '';
  const artistAlbum = currentTrack
    ? `${currentTrack.artist} • ${currentTrack.album}`
    : '';
  const titleOverflow = useOverflow(title);
  const artistAlbumOverflow = useOverflow(artistAlbum);
  const systemReducesMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const reduceMotion = useSettings().data?.reduceMotion || systemReducesMotion;

  // Get the setCurrentView function from the UI store
  const setCurrentView = useUIStore((state) => state.setCurrentView);

  const clearBrowserFilter = useLibraryStore(
    (state) => state.clearBrowserFilter,
  );
  const getBrowserFilter = useLibraryStore((state) => state.getBrowserFilter);
  const selectPlaylist = useLibraryStore((state) => state.selectPlaylist);
  const setSearchFilter = useLibraryStore((state) => state.setSearchFilter);

  // Fetch album art when current track changes
  useEffect(() => {
    if (currentTrack) {
      // Request album art from the main process
      window.electron.albumArt
        .get(currentTrack.filePath)
        .then((artData: string | null) => {
          setAlbumArt(artData);
          return artData;
        })
        .catch((error: Error) => {
          console.error('Error fetching album art:', error);
          setAlbumArt(null);
          return null;
        });

      // Send track update to main process for mini player sync
      window.electron.player.sendTrackUpdate(currentTrack);
    } else {
      setAlbumArt(null);

      // Send null track update to main process for mini player sync
      window.electron.player.sendTrackUpdate(null);
    }
  }, [currentTrack]);

  // Send playback state updates to main process for mini player sync
  useEffect(() => {
    window.electron.player.sendStateUpdate({
      paused,
      duration,
      volume,
      repeatMode,
      shuffleMode,
      position,
      canGoNext,
    });
  }, [paused, duration, position, volume, repeatMode, shuffleMode, canGoNext]);

  // Position-related formatting moved to PositionDisplay component to isolate updates

  // Open MiniPlayer in a new window
  const openMiniPlayer = () => {
    // Send a message to the main process to open a mini player window
    window.electron.miniPlayer.open();
  };

  // Listen for commands from miniPlayer (player.*) and from menu / keyboard
  // shortcuts (playback.*). Both routes invoke the same store actions.
  // Volume and paused are read when a command arrives, so changing them
  // doesn't tear down and re-add every listener.
  useEffect(() => {
    const { previewVolume, setVolume } = useSettingsAndPlaybackStore.getState();
    const stepVolume = (step: number) => {
      const current = getSettingsSnapshot()?.volume ?? 1.0;
      setVolume(Math.min(Math.max(current + step, 0), 1));
    };
    const unsubs: Array<() => void> = [
      window.electron.player.onPlayPause(() =>
        setPaused(!useSettingsAndPlaybackStore.getState().paused),
      ),
      window.electron.player.onNextTrack(() => skipToNextTrack()),
      window.electron.player.onPreviousTrack(() => skipToPreviousTrack()),
      window.electron.player.onSeek((seekPos) => seekToPosition(seekPos)),
      window.electron.player.onSetVolume(({ volume: newVolume, final }) =>
        final ? setVolume(newVolume) : previewVolume(newVolume),
      ),
      window.electron.player.onToggleRepeat(() => toggleRepeatMode()),
      window.electron.player.onToggleShuffle(() => toggleShuffleMode()),
      window.electron.playback.onPlayPause(togglePlayback),
      window.electron.playback.onNext(() => skipToNextTrack()),
      window.electron.playback.onPrevious(() => skipToPreviousTrack()),
      window.electron.playback.onVolumeUp(() => stepVolume(0.1)),
      window.electron.playback.onVolumeDown(() => stepVolume(-0.1)),
      window.electron.playback.onToggleRepeat(() => toggleRepeatMode()),
      window.electron.playback.onToggleShuffle(() => toggleShuffleMode()),
    ];

    return () => unsubs.forEach((unsubscribe) => unsubscribe());
  }, [
    skipToNextTrack,
    skipToPreviousTrack,
    seekToPosition,
    toggleRepeatMode,
    toggleShuffleMode,
    setPaused,
  ]);

  usePlayPauseKey(togglePlayback);

  // Setup MediaSession API
  useEffect(() => {
    if (!navigator.mediaSession) {
      console.error('Media Session not supported');
      return () => {};
    }

    // Set up action handlers
    navigator.mediaSession.setActionHandler(
      'previoustrack',
      skipToPreviousTrack,
    );
    navigator.mediaSession.setActionHandler('nexttrack', skipToNextTrack);

    navigator.mediaSession.setActionHandler('play', () => {
      setPaused(false);
    });

    navigator.mediaSession.setActionHandler('pause', () => {
      setPaused(true);
    });

    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime !== undefined) {
        seekToPosition(details.seekTime);
      }
    });

    // Update position state
    try {
      const safePosition = Math.min(position, duration);
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: safePosition,
      });
    } catch (error) {
      console.error('Failed to update media session position state:', error);
    }

    // Cleanup action handlers when component unmounts
    return () => {
      navigator.mediaSession.setActionHandler('previoustrack', null);
      navigator.mediaSession.setActionHandler('nexttrack', null);
      navigator.mediaSession.setActionHandler('play', null);
      navigator.mediaSession.setActionHandler('pause', null);
      navigator.mediaSession.setActionHandler('seekto', null);
    };
  }, [
    position,
    duration,
    skipToNextTrack,
    skipToPreviousTrack,
    setPaused,
    seekToPosition,
  ]);

  // Play/pause button icon size. Kept constant across widths so the
  // transport row reads identically at every screen size.
  const getPlayPauseIconSize = () => 'large' as const;

  // Render repeat icon based on repeat mode. Uses MaterialSymbolIcon
  // with a heavier weight (wght axis) so the stroked glyph has enough
  // solid interior to not read as a lighter gray than the other
  // transport icons due to anti-aliasing on its thin strokes. When
  // active, swaps to the *_on variants with the FILL axis enabled so
  // the rounded-square background reads as filled.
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

  // Render shuffle icon. Uses MaterialSymbolIcon with a heavier weight
  // (wght axis) so the stroked glyph has enough solid interior to not
  // read as a lighter gray than the other transport icons due to
  // anti-aliasing on its thin crossing strokes. When active, swaps to
  // shuffle_on with the FILL axis enabled so the rounded-square
  // background reads as filled.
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

  // Show the playing song in the list it's playing from, whichever view or
  // playlist is on screen now.
  const handleTrackTitleClick = () => {
    if (!currentTrack) return;
    const trackId = currentTrack.id;
    const viewId = sourcePlaylist?.id ?? 'library';

    // A search or browser filter left on that list may be hiding the song.
    const { artist, album } = getBrowserFilter(viewId);
    const visibleIds = getFilteredAndSortedTrackIds(
      sourcePlaylist ? 'playlist' : 'library',
      artist,
      album,
      sourcePlaylist?.id,
    );
    if (!visibleIds.includes(trackId)) {
      clearBrowserFilter(viewId);
      setSearchFilter(viewId, '');
    }

    if (sourcePlaylist) {
      selectPlaylist(sourcePlaylist.id);
      setCurrentView('playlists');
    } else {
      setCurrentView('library');
    }

    // Small delay to let React mount the view, which registers the function.
    // That function then waits for the list itself to be ready.
    setTimeout(() => {
      if (sourcePlaylist) window.hihatScrollToPlaylistTrack?.(trackId);
      else window.hihatScrollToLibraryTrack?.(trackId);
    }, 50);
  };

  return (
    <Paper
      aria-label="Player"
      component="section"
      data-testid="player"
      elevation={0}
      sx={{
        backgroundColor: (t) => t.palette.background.paper,
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        borderRadius: 0,
        WebkitAppRegion: 'no-drag', // Make sure the player is not draggable
      }}
    >
      {/* Silent audio element - used to keep media session alive */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio
        ref={audioRef}
        loop
        src={silenceAudio}
        style={{ display: 'none' }}
      />
      <Box
        sx={{
          display: 'grid',
          // Zoomed in far enough, centering the controls would leave no room
          // for the title. Give it everything the controls don't need.
          gridTemplateColumns: {
            xs: 'minmax(0, 1fr) auto auto',
            sm: '1fr auto 1fr',
          },
          alignItems: 'center',
          pl: 1,
          pr: 1,
          width: '100%',
          height: '100%',
          py: 0,
          borderTop: '1px solid',
          borderColor: (t) => t.palette.divider,
        }}
      >
        {/* Left cell: Album Art + Track Info */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
            overflow: 'hidden',
            minWidth: 0,
            height: '100%',
            py: 1,
          }}
        >
          {/* Album Art */}
          <Tooltip
            arrow
            placement="top"
            title={currentTrack ? 'Open MiniPlayer' : ''}
          >
            <ButtonBase
              aria-label="Open hihat mini player"
              data-testid="open-mini-player"
              disabled={!currentTrack}
              disableRipple
              onClick={openMiniPlayer}
              sx={{
                height: '100%',
                mr: 1.5,
                borderRadius: '4px',
                aspectRatio: '1/1',
                position: 'relative',
                flexShrink: 0,
                '&:hover .overlay': {
                  opacity: 1,
                  transition: hoverTransition.enter('opacity'),
                },
                // The artwork would cover a ring on the button itself.
                '&.Mui-focusVisible': { outline: 'none' },
                '&.Mui-focusVisible .overlay': {
                  opacity: 1,
                  outline: '2px solid #fff',
                  outlineOffset: '-2px',
                },
              }}
            >
              <AlbumArtCrossfade
                alt={currentTrack?.album || 'No album'}
                src={albumArt}
              />
              {currentTrack && (
                <Box
                  className="overlay"
                  sx={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    backgroundColor: 'rgba(0, 0, 0, 0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: 0,
                    transition: hoverTransition.leave('opacity'),
                  }}
                >
                  <OpenInNewIcon sx={{ color: 'white' }} />
                </Box>
              )}
            </ButtonBase>
          </Tooltip>

          {/* Track info */}
          <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden', pl: 0.5 }}>
            {currentTrack ? (
              <>
                <Tooltip
                  arrow
                  placement="top"
                  title={
                    <>
                      {titleOverflow.overflows && <div>{title}</div>}
                      Scroll to song in{' '}
                      {sourcePlaylist ? 'playlist' : 'library'}
                    </>
                  }
                >
                  <ButtonBase
                    aria-label={`${title}, show current song`}
                    data-testid="now-playing-title"
                    disableRipple
                    onClick={handleTrackTitleClick}
                    sx={{
                      '&:hover': {
                        textDecoration: 'underline',
                        color: 'primary.main',
                        transition: hoverTransition.enter('color'),
                      },
                      // Inside, where the box around it can't cut it off.
                      '&.Mui-focusVisible': { outlineOffset: '-2px' },
                      borderRadius: '4px',
                      display: 'block',
                      maxWidth: 'calc(100% + 4px)',
                      // Room for the focus ring, with the text still in line
                      // with the artist below.
                      ml: '-4px',
                      px: '4px',
                      textAlign: 'left',
                      transition: hoverTransition.leave('color'),
                      typography: 'body1',
                    }}
                  >
                    <ScrollingText
                      still={paused || reduceMotion}
                      text={title}
                      textOverflow={titleOverflow}
                    />
                  </ButtonBase>
                </Tooltip>
                <Tooltip
                  arrow
                  title={artistAlbumOverflow.overflows ? artistAlbum : ''}
                >
                  <Typography
                    color="textSecondary"
                    component="div"
                    sx={{ fontWeight: '500', userSelect: 'none' }}
                    variant="body2"
                  >
                    <ScrollingText
                      still={paused || reduceMotion}
                      text={artistAlbum}
                      textOverflow={artistAlbumOverflow}
                    />
                  </Typography>
                </Tooltip>
              </>
            ) : (
              <Typography color="textSecondary" variant="body1">
                ---
              </Typography>
            )}
          </Box>
        </Box>

        {/* Center cell: Playback controls */}
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            px: 2,
            py: 1,
            minWidth: 0,
            width: 'clamp(200px, 40vw, 500px)',
          }}
        >
          <Stack
            direction="row"
            spacing={0.75}
            sx={{
              alignItems: 'center',
              justifyContent: 'center',
              mb: 0.0,
              width: '100%',
            }}
          >
            <Tooltip arrow placement="top" title={getShuffleTooltipText()}>
              <span>
                <IconButton
                  aria-label="Shuffle"
                  aria-pressed={shuffleMode}
                  data-shuffle-mode={shuffleMode ? 'on' : 'off'}
                  data-testid="shuffle-button"
                  disabled={!currentTrack}
                  onClick={toggleShuffleMode}
                  size="medium"
                  sx={{
                    ...toggleIconButtonSx(shuffleMode),
                    padding: '4px',
                  }}
                >
                  {renderShuffleIcon()}
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip
              arrow
              placement="top"
              title={currentTrack ? 'Previous' : ''}
            >
              <span>
                <IconButton
                  aria-label="Previous"
                  data-testid="skip-previous-button"
                  disabled={!currentTrack}
                  onClick={skipToPreviousTrack}
                  size="medium"
                  sx={{
                    ...mutedIconButtonSx,
                    padding: '4px',
                  }}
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
            <Tooltip arrow placement="top" title={paused ? 'Play' : 'Pause'}>
              <span>
                <IconButton
                  aria-label={paused ? 'Play' : 'Pause'}
                  data-testid="play-pause-button"
                  disabled={!currentTrack}
                  disableRipple={false}
                  onClick={() => setPaused(!paused)}
                  size="large"
                  sx={{
                    mx: 1,
                    padding: '2px',
                    backgroundColor: 'text.primary',
                    color: 'background.default',
                    borderRadius: '50%',
                    '&:hover': { backgroundColor: 'text.secondary' },
                    '&.Mui-disabled': {
                      backgroundColor: 'action.disabledBackground',
                      color: 'action.disabled',
                    },
                  }}
                >
                  {!paused ? (
                    <Pause
                      data-testid="PauseIcon"
                      fontSize={getPlayPauseIconSize()}
                    />
                  ) : (
                    <PlayArrow
                      data-testid="PlayArrowIcon"
                      fontSize={getPlayPauseIconSize()}
                    />
                  )}
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip arrow placement="top" title={canGoNext ? 'Next' : ''}>
              <span>
                <IconButton
                  aria-label="Next"
                  data-testid="skip-next-button"
                  disabled={!canGoNext}
                  onClick={skipToNextTrack}
                  size="medium"
                  sx={{
                    ...mutedIconButtonSx,
                    padding: '4px',
                  }}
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
            <Tooltip arrow placement="top" title={getRepeatTooltipText()}>
              <span>
                <IconButton
                  aria-label={getRepeatTooltipText()}
                  data-repeat-mode={repeatMode}
                  data-testid="repeat-button"
                  disabled={!currentTrack}
                  onClick={toggleRepeatMode}
                  size="medium"
                  sx={{
                    ...toggleIconButtonSx(repeatMode !== 'off'),
                    padding: '4px',
                  }}
                >
                  {renderRepeatIcon()}
                </IconButton>
              </span>
            </Tooltip>
          </Stack>

          <PositionDisplay disabled={!currentTrack} />
        </Box>

        {/* Right cell: output-device button → volume slider → mute icon */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 1,
            minWidth: 0,
          }}
        >
          <Tooltip arrow placement="bottom" title="Audio output device">
            <IconButton
              aria-expanded={Boolean(outputAnchorEl)}
              aria-haspopup="menu"
              aria-label="Audio output device"
              data-testid="output-device-toggle"
              onClick={(e) => setOutputAnchorEl(e.currentTarget)}
              size="small"
              sx={{ ...mutedIconButtonSx, flexShrink: 0, ml: '2px' }}
            >
              <Speaker sx={{ fontSize: 20 }} />
            </IconButton>
          </Tooltip>
          <VolumeControl />
        </Box>
        <AudioOutputPopover
          anchorEl={outputAnchorEl}
          onClose={() => setOutputAnchorEl(null)}
          open={Boolean(outputAnchorEl)}
        />
      </Box>
    </Paper>
  );
}
