import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
} from '@mui/material';
import type { Track } from '../../types/dbTypes';
import type { AlbumMetadataChanges } from '../../types/ipc';
import { useUpdateAlbumMetadata } from '../queries';
import { useSettingsAndPlaybackStore, useUIStore } from '../stores';
import type { AlbumGroup } from '../utils/albumGrouping';
import { parseNum } from '../utils/formatters';

const FIELDS = [
  { key: 'album', label: 'Album' },
  { key: 'albumArtist', label: 'Album Artist' },
  { key: 'genre', label: 'Genre' },
  { key: 'year', label: 'Year' },
] as const;

type Field = (typeof FIELDS)[number]['key'];

/** The value every track shares, or null when they differ. */
function sharedValue(tracks: Track[], field: Field): string | null {
  const first = tracks[0][field];
  return tracks.every((track) => track[field] === first)
    ? String(first ?? '')
    : null;
}

interface AlbumMetadataFormProps {
  album: AlbumGroup;
  onClose: () => void;
}

// Mounted by the dialog each time it opens, so its state always starts
// from the album's current tags.
function AlbumMetadataForm({ album, onClose }: AlbumMetadataFormProps) {
  const { tracks } = album;
  const updateAlbum = useUpdateAlbumMetadata();
  // Only what the user typed. Untouched fields aren't saved, so songs that
  // differ (say, in genre) keep their own values.
  const [edits, setEdits] = useState<Partial<Record<Field, string>>>({});

  const isInvalid = (field: Field) => {
    const value = edits[field]?.trim();
    if (value === undefined) return false;
    if (field === 'year') return !/^\d*$/.test(value);
    return field !== 'genre' && value === '';
  };
  const errorText = (field: Field) => {
    if (!isInvalid(field)) return undefined;
    if (field === 'year') return 'Enter a year, like 1998';
    return field === 'album' ? 'Enter an album name' : 'Enter an artist';
  };
  const canSave =
    Object.keys(edits).length > 0 && !FIELDS.some(({ key }) => isInvalid(key));

  const handleSave = async () => {
    // A stray space would list the album twice in the browser panel.
    const { year, ...text }: typeof edits = Object.fromEntries(
      Object.entries(edits).map(([key, value]) => [key, value.trim()]),
    );
    const metadata: AlbumMetadataChanges = {
      ...text,
      ...(year !== undefined && { year: parseNum(year) }),
    };
    const trackIds = tracks.map((track) => track.id);
    try {
      const { failures } = await updateAlbum.mutateAsync({
        metadata,
        trackIds,
      });
      useSettingsAndPlaybackStore.getState().refreshCurrentTrack(trackIds);
      useUIStore
        .getState()
        .showNotification(
          failures.length === 0
            ? 'Album updated'
            : `Album updated in hihat, but ${failures.length} of ${tracks.length} files couldn’t be changed`,
          failures.length === 0 ? 'success' : 'warning',
        );
      onClose();
    } catch {
      // The mutation hook already showed the error; keep the edits open.
    }
  };

  return (
    <>
      <DialogTitle>Edit Album</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 1 }} variant="body2">
          Changes apply to every song on this album (
          {tracks.length.toLocaleString()}).
        </DialogContentText>
        {FIELDS.map(({ key, label }, index) => {
          const shared = sharedValue(tracks, key);
          return (
            <TextField
              key={key}
              autoFocus={index === 0}
              error={isInvalid(key)}
              fullWidth
              helperText={errorText(key)}
              id={`album-${key}`}
              label={label}
              margin="dense"
              onChange={(e) => setEdits({ ...edits, [key]: e.target.value })}
              placeholder={shared === null ? 'Mixed' : undefined}
              slotProps={{
                htmlInput: { 'data-testid': `album-${key}-input` },
                inputLabel: shared === null ? { shrink: true } : undefined,
              }}
              value={edits[key] ?? shared ?? ''}
            />
          );
        })}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          disabled={!canSave || updateAlbum.isPending}
          onClick={handleSave}
        >
          {updateAlbum.isPending ? 'Saving...' : 'Save'}
        </Button>
      </DialogActions>
    </>
  );
}

interface AlbumMetadataDialogProps extends AlbumMetadataFormProps {
  open: boolean;
}

export default function AlbumMetadataDialog({
  album,
  onClose,
  open,
}: AlbumMetadataDialogProps) {
  return (
    <Dialog
      data-testid="album-metadata-dialog"
      fullWidth
      maxWidth="sm"
      onClose={onClose}
      open={open}
    >
      <AlbumMetadataForm album={album} onClose={onClose} />
    </Dialog>
  );
}
