import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import EditIcon from '@mui/icons-material/Edit';
import type { Track } from '../../types/dbTypes';
import { useAlbumArt } from '../queries/albumArt';
import { useSettingsAndPlaybackStore } from '../stores';
import { formatDuration } from '../utils/formatters';
import { groupTracksByAlbum, type AlbumGroup } from '../utils/albumGrouping';
import { getRowClassName } from '../utils/tableConfig';

interface AlbumViewProps {
  tracks: Track[];
  onEditTrack: (trackId: string) => void;
  onEditAlbum: (album: AlbumGroup) => void;
  onArtwork: (album: AlbumGroup, imagePath: string | null) => void;
}

function AlbumArtwork({ track, album }: { track: Track; album: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const { data } = useAlbumArt(track.filePath, { enabled: visible });

  useEffect(() => {
    const container = containerRef.current;
    if (!container || visible) return undefined;
    if (!('IntersectionObserver' in window)) {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '480px' },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [visible]);

  return data ? (
    <Box
      alt={`Album artwork for ${album}`}
      component="img"
      src={data}
      sx={{
        borderRadius: 1,
        boxShadow: 3,
        height: 240,
        objectFit: 'cover',
        width: 240,
      }}
    />
  ) : (
    <Box
      ref={containerRef}
      aria-label={`No album artwork for ${album}`}
      sx={{
        alignItems: 'center',
        background: 'linear-gradient(135deg, #263238, #101418)',
        borderRadius: 1,
        boxShadow: 3,
        color: 'rgba(255,255,255,.45)',
        display: 'flex',
        height: 240,
        justifyContent: 'center',
        width: 240,
      }}
    >
      <Typography variant="h2">♪</Typography>
    </Box>
  );
}

function AlbumSection({
  album,
  currentTrackId,
  onArtwork,
  onEditAlbum,
  onEditTrack,
  playbackSource,
  showArtistHeading,
}: AlbumViewProps & {
  album: AlbumGroup;
  currentTrackId?: string;
  playbackSource?: string;
  showArtistHeading: boolean;
}) {
  const playTrack = useSettingsAndPlaybackStore(
    (state) => state.selectSpecificSong,
  );
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const firstTrack = album.tracks[0];
  const totalDuration = useMemo(
    () => album.tracks.reduce((sum, track) => sum + (track.duration || 0), 0),
    [album.tracks],
  );
  const playAlbum = () => playTrack(firstTrack.id, 'library');
  const playIndividualTrack = (trackId: string) => {
    playTrack(trackId, 'library');
  };

  return (
    <Box sx={{ mb: 4 }}>
      {showArtistHeading && (
        <Box
          sx={{
            alignItems: 'center',
            display: 'flex',
            justifyContent: 'space-between',
            mb: 1,
          }}
        >
          <Typography
            color="text.secondary"
            sx={{ fontWeight: 600 }}
            variant="h6"
          >
            {album.artist}
          </Typography>
        </Box>
      )}
      <Box
        sx={{
          border: 1,
          borderColor: 'divider',
          borderRadius: 2,
          display: 'flex',
          gap: 2,
          p: 2,
        }}
      >
        <AlbumArtwork album={album.album} track={firstTrack} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box
            sx={{
              alignItems: 'flex-start',
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontWeight: 700 }} variant="h5">
                {album.album}
              </Typography>
              <Typography color="text.secondary" variant="body2">
                {album.artist}
              </Typography>
              <Typography color="text.secondary" variant="body2">
                {[firstTrack.genre, firstTrack.year]
                  .filter(Boolean)
                  .join(' · ')}
              </Typography>
              <Typography color="text.secondary" variant="caption">
                {album.tracks.length} tracks · {formatDuration(totalDuration)}
              </Typography>
            </Box>
            <Stack direction="row">
              <Tooltip title="Play album">
                <IconButton
                  aria-label={`Play album ${album.album}`}
                  onClick={playAlbum}
                  size="small"
                >
                  <PlayArrowIcon />
                </IconButton>
              </Tooltip>
              <IconButton
                aria-label={`Album actions for ${album.album}`}
                onClick={(event) => setAnchor(event.currentTarget)}
                size="small"
              >
                <MoreVertIcon />
              </IconButton>
              <Menu
                anchorEl={anchor}
                onClose={() => setAnchor(null)}
                open={Boolean(anchor)}
              >
                <MenuItem
                  onClick={() => {
                    setAnchor(null);
                    onEditAlbum(album);
                  }}
                >
                  <EditIcon fontSize="small" sx={{ mr: 1 }} /> Edit Album
                  Metadata
                </MenuItem>
                <MenuItem
                  onClick={async () => {
                    setAnchor(null);
                    const result = await window.electron.dialog.selectImage();
                    if (
                      !('error' in result) &&
                      !result.canceled &&
                      result.filePaths[0]
                    ) {
                      onArtwork(album, result.filePaths[0]);
                    }
                  }}
                >
                  Change Album Artwork
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setAnchor(null);
                    onArtwork(album, null);
                  }}
                >
                  Remove Album Artwork
                </MenuItem>
              </Menu>
            </Stack>
          </Box>
          <Divider sx={{ my: 1 }} />
          {album.tracks.map((track, index) => (
            <Box
              key={track.id}
              className={getRowClassName(
                track.id,
                currentTrackId,
                undefined,
                playbackSource ?? '',
                'library',
                undefined,
                undefined,
                index,
              )}
              onContextMenu={(event) => {
                event.preventDefault();
                onEditTrack(track.id);
              }}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                playIndividualTrack(track.id);
              }}
              role="button"
              sx={{
                display: 'grid',
                gridTemplateColumns:
                  '42px minmax(0, 1fr) minmax(120px, .45fr) 64px',
                gap: 1,
                px: 1,
                py: 0.45,
              }}
              tabIndex={0}
            >
              <Typography color="text.secondary" variant="body2">
                {track.discNumber && track.totalDiscs && track.totalDiscs > 1
                  ? `${track.discNumber}.${track.trackNumber ?? index + 1}`
                  : (track.trackNumber ?? index + 1)}
              </Typography>
              <Typography noWrap variant="body2">
                {track.title || 'Unknown Title'}
              </Typography>
              <Typography color="text.secondary" noWrap variant="body2">
                {track.artist}
              </Typography>
              <Typography
                color="text.secondary"
                sx={{ textAlign: 'right' }}
                variant="body2"
              >
                {formatDuration(track.duration || 0)}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  );
}

export default function AlbumView({
  tracks,
  onEditAlbum,
  onEditTrack,
  onArtwork,
}: AlbumViewProps) {
  const currentTrackId = useSettingsAndPlaybackStore(
    (state) => state.currentTrack?.id,
  );
  const playbackSource = useSettingsAndPlaybackStore(
    (state) => state.playbackSource,
  );
  const albums = useMemo(() => groupTracksByAlbum(tracks), [tracks]);
  if (albums.length === 0) {
    return (
      <Typography color="text.secondary" sx={{ p: 4 }} variant="body2">
        No albums match your search.
      </Typography>
    );
  }
  return (
    <Box
      className="vt-container"
      sx={{
        height: 0,
        px: 2,
        py: 1,
      }}
    >
      {albums.map((album, index) => (
        <AlbumSection
          key={album.key}
          album={album}
          currentTrackId={currentTrackId}
          onArtwork={onArtwork}
          onEditAlbum={onEditAlbum}
          onEditTrack={onEditTrack}
          playbackSource={playbackSource}
          showArtistHeading={
            index === 0 || albums[index - 1].artist !== album.artist
          }
          tracks={tracks}
        />
      ))}
    </Box>
  );
}
