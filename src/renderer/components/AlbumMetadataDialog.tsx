import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from '@mui/material';
import type { AlbumGroup } from '../utils/albumGrouping';
import { useUpdateAlbumMetadata } from '../queries/tracks';

interface AlbumMetadataDialogProps {
  album: AlbumGroup | null;
  onClose: () => void;
}

export default function AlbumMetadataDialog({
  album,
  onClose,
}: AlbumMetadataDialogProps) {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [genre, setGenre] = useState('');
  const [year, setYear] = useState('');
  const mutation = useUpdateAlbumMetadata();

  useEffect(() => {
    if (!album) return;
    setTitle(album.album);
    setArtist(album.artist);
    setGenre(album.tracks[0]?.genre ?? '');
    setYear(album.tracks[0]?.year == null ? '' : String(album.tracks[0].year));
  }, [album]);

  const save = async () => {
    if (!album) return;
    await mutation.mutateAsync({
      trackIds: album.tracks.map((track) => track.id),
      metadata: {
        album: title,
        albumArtist: artist,
        genre,
        year: year.trim() ? Number.parseInt(year, 10) || null : null,
      },
    });
    onClose();
  };

  return (
    <Dialog fullWidth maxWidth="sm" onClose={onClose} open={album !== null}>
      <DialogTitle>Edit Album Metadata</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 1 }} variant="body2">
          Changes will be written to {album?.tracks.length ?? 0} tracks. Track
          titles, artists, numbering, and playback metadata are preserved.
        </Typography>
        <TextField
          fullWidth
          label="Album"
          margin="dense"
          onChange={(event) => setTitle(event.target.value)}
          value={title}
        />
        <TextField
          fullWidth
          label="Album Artist"
          margin="dense"
          onChange={(event) => setArtist(event.target.value)}
          value={artist}
        />
        <TextField
          fullWidth
          label="Genre"
          margin="dense"
          onChange={(event) => setGenre(event.target.value)}
          value={genre}
        />
        <TextField
          fullWidth
          label="Year"
          margin="dense"
          onChange={(event) => setYear(event.target.value)}
          value={year}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          disabled={!album || mutation.isPending}
          onClick={save}
          variant="contained"
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}
