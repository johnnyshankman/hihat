import { useEffect } from 'react';
import { useTheme } from '@mui/material/styles';

/**
 * Sync the MUI palette to the CSS custom properties that virtualTable.css
 * and albumView.css are written against. Call it from every view that uses
 * those stylesheets, since any of them can be the first one on screen.
 */
export default function useTableThemeVars(): void {
  const theme = useTheme();
  useEffect(() => {
    const root = document.documentElement;
    const isDark = theme.palette.mode === 'dark';

    root.style.setProperty('--vt-bg-default', theme.palette.background.default);
    root.style.setProperty('--vt-bg-paper', theme.palette.background.paper);
    root.style.setProperty('--vt-divider', theme.palette.divider);
    root.style.setProperty('--vt-text-primary', theme.palette.text.primary);
    root.style.setProperty('--vt-text-secondary', theme.palette.text.secondary);

    // Alternating row color — semantic token defined in materialTheme.ts
    // so the value lives with the rest of the palette, not inline here.
    root.style.setProperty('--vt-bg-even', theme.palette.tableStripe);

    // Row under the pointer
    root.style.setProperty('--vt-bg-hover', theme.palette.rowHover);

    // Selected row
    root.style.setProperty(
      '--vt-bg-selected',
      isDark ? theme.palette.grey[600] : theme.palette.grey[400],
    );

    // Scrollbar
    root.style.setProperty(
      '--vt-scrollbar-thumb',
      isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
    );
    root.style.setProperty(
      '--vt-scrollbar-thumb-hover',
      isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)',
    );

    // Playing stripe gradients
    root.style.setProperty(
      '--vt-stripe-playing',
      isDark
        ? `repeating-linear-gradient(45deg, rgba(255,255,255,0.04), rgba(255,255,255,0.04) 10px, rgba(255,255,255,0.10) 10px, rgba(255,255,255,0.10) 20px)`
        : `repeating-linear-gradient(45deg, rgba(0,0,0,0.04), rgba(0,0,0,0.04) 10px, rgba(0,0,0,0.10) 10px, rgba(0,0,0,0.10) 20px)`,
    );

    // Playing + selected stripe gradients. The two grays are as close as the
    // stripes above, so they don't compete with the text on them. The lighter
    // one also has to leave white text readable in the dark theme.
    root.style.setProperty(
      '--vt-stripe-playing-selected',
      isDark
        ? `repeating-linear-gradient(45deg, #6a6a6a, #6a6a6a 10px, ${theme.palette.grey[700]} 10px, ${theme.palette.grey[700]} 20px)`
        : `repeating-linear-gradient(45deg, ${theme.palette.grey[400]}, ${theme.palette.grey[400]} 10px, #cacaca 10px, #cacaca 20px)`,
    );
  }, [theme]);
}
