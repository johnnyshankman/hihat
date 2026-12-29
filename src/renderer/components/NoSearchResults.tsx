import { Box, Typography } from '@mui/material';
import { fadeIn } from '../styles/motion';

/** Stands in for the songs when a search or browser filter hides them all. */
export default function NoSearchResults() {
  return (
    <Box
      sx={{
        animation: fadeIn('fast'),
        display: 'flex',
        justifyContent: 'center',
        pt: 6,
      }}
    >
      <Typography color="text.secondary" variant="body2">
        No songs match your search.
      </Typography>
    </Box>
  );
}
