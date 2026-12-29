import React from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import { useUIStore } from '../stores';
import { duration, easing } from '../styles/motion';
import MaterialSymbolIcon from './MaterialSymbolIcon';
import NotificationButton from './NotificationButton';

interface ToolbarActionsProps {
  onSearchToggle: () => void;
  showSearch: boolean;
}

/**
 * The search, browser and notification buttons at the right end of the
 * toolbar. Every view (Songs, Albums, playlists) renders this one component,
 * so the buttons never shift when switching between them.
 */
export default function ToolbarActions({
  onSearchToggle,
  showSearch,
}: ToolbarActionsProps) {
  const browserOpen = useUIStore((state) => state.browserOpen);
  const setBrowserOpen = useUIStore((state) => state.setBrowserOpen);

  return (
    <Box
      data-testid="toolbar-actions"
      sx={{
        display: 'flex',
        // With each button's 5px padding this leaves 12px between icons,
        // the same as the settings and sidebar buttons in the sidebar.
        gap: '2px',
        alignItems: 'center',
        flexShrink: 0,
      }}
    >
      <Tooltip title={showSearch ? 'Close search' : 'Search'}>
        <IconButton
          aria-label="Show/Hide search"
          data-testid="search-toggle"
          onClick={onSearchToggle}
          size="small"
          sx={{
            color: showSearch ? 'text.primary' : 'text.secondary',
            '&:hover': {
              color: 'text.primary',
            },
            WebkitAppRegion: 'no-drag',
          }}
        >
          {showSearch ? (
            <SearchOffRoundedIcon sx={{ fontSize: 20 }} />
          ) : (
            <SearchRoundedIcon sx={{ fontSize: 20 }} />
          )}
        </IconButton>
      </Tooltip>
      <Tooltip title={browserOpen ? 'Hide Browser' : 'Show Browser'}>
        <IconButton
          aria-controls="browser-panel"
          aria-expanded={browserOpen}
          aria-label="Show/Hide browser"
          data-testid="browser-toggle"
          onClick={() => setBrowserOpen(!browserOpen)}
          size="small"
          sx={{
            color: browserOpen ? 'text.primary' : 'text.secondary',
            '&:hover': {
              color: 'text.primary',
            },
            WebkitAppRegion: 'no-drag',
          }}
        >
          <Box
            sx={{
              display: 'inline-flex',
              transform: browserOpen ? 'rotate(180deg)' : 'rotate(0deg)',
              transition: `transform ${duration.fast} ${easing.out}`,
            }}
          >
            <MaterialSymbolIcon fontSize="small" icon="top_panel_open" />
          </Box>
        </IconButton>
      </Tooltip>
      <NotificationButton />
    </Box>
  );
}
