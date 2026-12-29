import { useState } from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import MinimizeIcon from '@mui/icons-material/Remove';
import MaximizeIcon from '@mui/icons-material/CropSquare';
import RestoreIcon from '@mui/icons-material/FilterNone';
import { hitAreaSx } from '../styles/iconButtonStyles';
import { hoverTransition } from '../styles/motion';

export default function WindowControls() {
  const [isMaximized, setIsMaximized] = useState(false);

  const controls = [
    {
      color: '#ff5f57',
      Icon: CloseIcon,
      label: 'Close',
      onClick: () => window.electron.window.close(),
    },
    {
      color: '#ffbd2e',
      Icon: MinimizeIcon,
      label: 'Minimize',
      onClick: () => window.electron.window.minimize(),
    },
    {
      color: '#28c940',
      Icon: isMaximized ? RestoreIcon : MaximizeIcon,
      label: isMaximized ? 'Restore' : 'Maximize',
      onClick: () => {
        // NOTE: badly named function, it actually toggles the maximize state, it doesn't just maximize.
        window.electron.window.maximize();
        setIsMaximized(!isMaximized);
      },
    },
  ];

  return (
    <Box
      sx={{
        display: 'flex',
        // Leaves each button a full-size hit area of its own.
        gap: '12px',
        WebkitAppRegion: 'no-drag',
        '& .MuiSvgIcon-root': {
          color: 'black',
          fontSize: '8px',
          opacity: 0,
          transition: hoverTransition.leave('opacity'),
        },
        // As in macOS, pointing at one shows what all of them do.
        '&:hover .MuiSvgIcon-root, &:has(.Mui-focusVisible) .MuiSvgIcon-root': {
          opacity: 1,
          transition: hoverTransition.enter('opacity'),
        },
      }}
    >
      {controls.map(({ color, Icon, label, onClick }) => (
        <Tooltip key={color} title={label}>
          <IconButton
            onClick={onClick}
            size="small"
            sx={{
              ...hitAreaSx,
              width: '12px',
              height: '12px',
              bgcolor: ({ palette }) =>
                palette.grey[palette.mode === 'dark' ? 500 : 600],
              '&:hover': { bgcolor: color },
              padding: 0,
            }}
          >
            <Icon />
          </IconButton>
        </Tooltip>
      ))}
    </Box>
  );
}
