import { useState, useEffect, useRef } from 'react';
import {
  Box,
  Typography,
  IconButton,
  Slider,
  Paper,
  Stack,
  Tooltip,
  useTheme,
} from '@mui/material';
import {
  PlayArrow,
  Pause,
  Speaker,
  VolumeUp,
  VolumeDown,
  VolumeOff,
} from '@mui/icons-material';
import Marquee from 'react-fast-marquee';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import MusicNoteIcon from '@mui/icons-material/MusicNote';
import MaterialSymbolIcon from './MaterialSymbolIcon';
import {
  useSettingsAndPlaybackStore,
  useUIStore,
  useLibraryStore,
} from '../stores';
import { usePlaylists, useSettings } from '../queries';
import { getFilteredAndSortedTrackIds } from '../utils/trackSelectionUtils';
import PositionDisplay from './PositionDisplay';
import AudioOutputPopover from './AudioOutputPopover';
import {
  mutedIconButtonSx,
  toggleIconButtonSx,
} from '../styles/iconButtonStyles';
import { playerSliderSx } from '../styles/sliderStyles';
import { fadeIn, hoverTransition } from '../styles/motion';
import silenceAudio from '../assets/silence.mp3';

// Album art placeholder component
function AlbumArtPlaceholder() {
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
  // Volume is server state via TanStack Query. setVolume on the
  // playback store still owns the write-side (it applies to the
  // Gapless-5 engine synchronously, then mirrors into the TQ cache
  // and persists via IPC).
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
  const setVolume = useSettingsAndPlaybackStore((state) => state.setVolume);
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
  const [isTitleScrolling, setIsTitleScrolling] = useState(false);
  const [isArtistAlbumScrolling, setIsArtistAlbumScrolling] = useState(false);
  const [outputAnchorEl, setOutputAnchorEl] = useState<HTMLElement | null>(
    null,
  );
  // Refs for title and artist+album text elements
  const titleRef = useRef<HTMLDivElement>(null);
  const titleRef2 = useRef<HTMLDivElement>(null);
  const artistAlbumRef = useRef<HTMLDivElement>(null);
  const artistAlbumRef2 = useRef<HTMLDivElement>(null);
  const trackInfoRef = useRef<HTMLDivElement>(null);

  // Get the setCurrentView function from the UI store
  const setCurrentView = useUIStore((state) => state.setCurrentView);

  const clearBrowserFilter = useLibraryStore(
    (state) => state.clearBrowserFilter,
  );
  const getBrowserFilter = useLibraryStore((state) => state.getBrowserFilter);
  const selectPlaylist = useLibraryStore((state) => state.selectPlaylist);
  const setSearchFilter = useLibraryStore((state) => state.setSearchFilter);

  const theme = useTheme();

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

  // Remember the last non-zero volume so clicking the volume icon can
  // toggle between muted and the user's previous level.
  // Code smell: there should be a point where we declarative change volume and can store this value instead of reacting to prop change?
  const prevVolumeRef = useRef(volume > 0 ? volume : 1);
  useEffect(() => {
    if (volume > 0) prevVolumeRef.current = volume;
  }, [volume]);

  const handleMuteToggle = () => {
    if (volume > 0) {
      setVolume(0);
    } else {
      setVolume(prevVolumeRef.current || 1);
    }
  };

  // Open MiniPlayer in a new window
  const openMiniPlayer = () => {
    // Send a message to the main process to open a mini player window
    window.electron.miniPlayer.open();
  };

  // Listen for commands from miniPlayer (player.*) and from menu / keyboard
  // shortcuts (playback.*). Both routes invoke the same store actions.
  useEffect(() => {
    const unsubs: Array<() => void> = [
      window.electron.player.onPlayPause(() => setPaused(!paused)),
      window.electron.player.onNextTrack(() => skipToNextTrack()),
      window.electron.player.onPreviousTrack(() => skipToPreviousTrack()),
      window.electron.player.onSeek((seekPos) => seekToPosition(seekPos)),
      window.electron.player.onSetVolume((newVolume) => setVolume(newVolume)),
      window.electron.player.onToggleRepeat(() => toggleRepeatMode()),
      window.electron.player.onToggleShuffle(() => toggleShuffleMode()),
      window.electron.playback.onNext(() => skipToNextTrack()),
      window.electron.playback.onPrevious(() => skipToPreviousTrack()),
      window.electron.playback.onVolumeUp(() =>
        setVolume(Math.min(volume + 0.1, 1.0)),
      ),
      window.electron.playback.onVolumeDown(() =>
        setVolume(Math.max(volume - 0.1, 0)),
      ),
      window.electron.playback.onToggleRepeat(() => toggleRepeatMode()),
      window.electron.playback.onToggleShuffle(() => toggleShuffleMode()),
    ];

    return () => unsubs.forEach((unsubscribe) => unsubscribe());
  }, [
    skipToNextTrack,
    skipToPreviousTrack,
    seekToPosition,
    setVolume,
    toggleRepeatMode,
    toggleShuffleMode,
    setPaused,
    paused,
    volume,
  ]);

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

  // Render volume icon based on volume level
  const renderVolumeIcon = () => {
    if (volume === 0) {
      return <VolumeOff sx={{ fontSize: 20 }} />;
    }
    if (volume < 0.5) {
      return <VolumeDown sx={{ fontSize: 20 }} />;
    }
    return <VolumeUp sx={{ fontSize: 20 }} />;
  };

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
        return 'Repeat: Current Track';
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

  // Check if title text overflows its container
  useEffect(() => {
    const checkTitleOverflow = () => {
      // Try to measure from the static ref first
      if (titleRef.current) {
        const isOverflowing =
          titleRef.current.scrollWidth > titleRef.current.clientWidth;
        setIsTitleScrolling(isOverflowing);
        return;
      }

      // If marquee is showing, measure the text width against the track-info
      // container directly. (The previous parentElement.parentElement.parentElement
      // chain landed inside react-fast-marquee's internal `.rfm-marquee` flex
      // wrapper, which is at least 2x the single-child width — so the check
      // was effectively always false.)
      if (titleRef2.current && trackInfoRef.current) {
        const textWidth = titleRef2.current.scrollWidth;
        const containerWidth = trackInfoRef.current.clientWidth;
        setIsTitleScrolling(textWidth > containerWidth);
      }
    };

    checkTitleOverflow();

    // Create a ResizeObserver to watch for size changes on the Typography parent container
    const resizeObserver = new ResizeObserver(checkTitleOverflow);

    // Observe the Track Info Box which always resizes with the window
    const typographyContainer = trackInfoRef.current;
    if (typographyContainer) {
      resizeObserver.observe(typographyContainer);
    }

    return () => {
      if (typographyContainer) {
        resizeObserver.unobserve(typographyContainer);
      }
    };
  }, [currentTrack?.title]);

  // Check if artist+album text overflows its container
  useEffect(() => {
    const checkArtistAlbumOverflow = () => {
      // Try to measure from the static ref first
      if (artistAlbumRef.current) {
        const isOverflowing =
          artistAlbumRef.current.scrollWidth >
          artistAlbumRef.current.clientWidth;
        setIsArtistAlbumScrolling(isOverflowing);
        return;
      }

      // If marquee is showing, measure against the track-info container
      // directly. See note in the title effect for why the previous
      // parentElement traversal was wrong.
      if (artistAlbumRef2.current && trackInfoRef.current) {
        const textWidth = artistAlbumRef2.current.scrollWidth;
        const containerWidth = trackInfoRef.current.clientWidth;
        setIsArtistAlbumScrolling(textWidth > containerWidth);
      }
    };

    checkArtistAlbumOverflow();

    // Observe the Track Info Box which always resizes with the window.
    // (Previously this resolved to a different element depending on which
    // ref was populated at effect-mount time, leaving a stale observer
    // target after state flips.)
    const resizeObserver = new ResizeObserver(checkArtistAlbumOverflow);
    const typographyContainer = trackInfoRef.current;
    if (typographyContainer) {
      resizeObserver.observe(typographyContainer);
    }

    return () => {
      if (typographyContainer) {
        resizeObserver.unobserve(typographyContainer);
      }
    };
  }, [currentTrack?.artist, currentTrack?.album]);

  return (
    <Paper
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
          gridTemplateColumns: '1fr auto 1fr',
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
            <Box
              onClick={currentTrack ? openMiniPlayer : undefined}
              sx={{
                height: '100%',
                mr: 2,
                borderRadius: '4px',
                aspectRatio: '1/1',
                cursor: currentTrack ? 'pointer' : 'default',
                position: 'relative',
                flexShrink: 0,
                '&:hover .overlay': {
                  opacity: 1,
                  transition: hoverTransition.enter('opacity'),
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
            </Box>
          </Tooltip>

          {/* Track info */}
          <Box
            ref={trackInfoRef}
            sx={{
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              display: { xs: 'none', sm: 'block' },
            }}
          >
            {currentTrack ? (
              <>
                <Tooltip
                  arrow
                  placement="top"
                  title={
                    playbackSource
                      ? `Scroll to song in ${sourcePlaylist ? 'playlist' : 'library'}`
                      : ''
                  }
                >
                  <Typography
                    component="div"
                    data-testid="now-playing-title"
                    onClick={handleTrackTitleClick}
                    sx={{
                      cursor: playbackSource ? 'pointer' : 'default',
                      '&:hover': {
                        textDecoration: playbackSource ? 'underline' : 'none',
                        color: playbackSource ? 'primary.main' : 'inherit',
                        transition: hoverTransition.enter('color'),
                      },
                      transition: hoverTransition.leave('color'),
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      width: 'fit-content',
                      maxWidth: '100%',
                      userSelect: 'none',
                    }}
                    variant="body1"
                  >
                    {isTitleScrolling ? (
                      <Marquee
                        gradient
                        gradientColor={theme.palette.background.default}
                        gradientWidth={10}
                        speed={30}
                      >
                        <div ref={titleRef2}>
                          {currentTrack.title}&nbsp;&nbsp;•&nbsp;&nbsp;
                        </div>
                      </Marquee>
                    ) : (
                      <div ref={titleRef}>{currentTrack.title}</div>
                    )}
                  </Typography>
                </Tooltip>
                <Typography
                  color="textSecondary"
                  component="div"
                  sx={{
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontWeight: '500',
                    userSelect: 'none',
                  }}
                  variant="body2"
                >
                  {isArtistAlbumScrolling ? (
                    <Marquee
                      gradient
                      gradientColor={theme.palette.background.default}
                      gradientWidth={10}
                      speed={30}
                    >
                      <div ref={artistAlbumRef2}>
                        {currentTrack.artist} • {currentTrack.album}
                        &nbsp;&nbsp;•&nbsp;&nbsp;
                      </div>
                    </Marquee>
                  ) : (
                    <div ref={artistAlbumRef}>
                      {currentTrack.artist} • {currentTrack.album}
                    </div>
                  )}
                </Typography>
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
              aria-label="Audio output device"
              data-testid="output-device-toggle"
              onClick={(e) => setOutputAnchorEl(e.currentTarget)}
              size="small"
              sx={{ ...mutedIconButtonSx, flexShrink: 0, ml: '2px' }}
            >
              <Speaker sx={{ fontSize: 20 }} />
            </IconButton>
          </Tooltip>
          <Slider
            aria-label="Volume"
            data-testid="volume-slider"
            max={1}
            onChange={(_, value) => setVolume(value as number)}
            size="small"
            step={0.01}
            sx={{
              width: 120,
              maxWidth: '100%',
              minWidth: 40,
              flexShrink: 1,
              ...playerSliderSx,
            }}
            value={volume}
          />
          <Tooltip
            arrow
            placement="bottom"
            title={volume === 0 ? 'Unmute' : 'Mute'}
          >
            <IconButton
              aria-label={volume === 0 ? 'Unmute' : 'Mute'}
              data-testid="volume-mute-toggle"
              onClick={handleMuteToggle}
              size="small"
              sx={{
                color: volume === 0 ? 'text.primary' : 'text.secondary',
                '&:hover': {
                  color: 'text.primary',
                },
                flexShrink: 0,
              }}
            >
              {renderVolumeIcon()}
            </IconButton>
          </Tooltip>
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
