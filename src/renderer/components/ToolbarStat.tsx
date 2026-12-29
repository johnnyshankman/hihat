import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';

interface ToolbarStatProps {
  children: ReactNode;
  icon: ReactNode;
}

/** A small pill in the toolbar, such as the number of songs. */
export default function ToolbarStat({ children, icon }: ToolbarStatProps) {
  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        borderRadius: '8px',
        backgroundColor: ({ palette }) =>
          palette.grey[palette.mode === 'dark' ? 800 : 200],
        // Secondary text is a little too dim on the dark theme's pill.
        color: ({ palette }) =>
          palette.mode === 'dark' ? palette.grey[400] : palette.text.secondary,
        px: 1.5,
        height: 22,
        justifyContent: 'center',
        userSelect: 'none',
        flexShrink: 0,
      }}
    >
      <Typography sx={{ lineHeight: 1, fontSize: '13px' }} variant="body2">
        {children}&nbsp;
      </Typography>
      {icon}
    </Box>
  );
}
