/**
 * Material UI Theme Configuration
 *
 * This file defines the light and dark themes for the application using Material UI's theming system.
 * It provides consistent styling across the application and supports theme switching.
 */

import { createTheme, type Theme, ThemeOptions } from '@mui/material/styles';
import { hoverTransition } from './motion';

declare module '@mui/material/styles' {
  interface Palette {
    tableStripe: string;
    rowHover: string;
    resizeLine: string;
    sheet: string;
    sheetGroup: string;
  }
  interface PaletteOptions {
    tableStripe?: string;
    rowHover?: string;
    resizeLine?: string;
    sheet?: string;
    sheetGroup?: string;
  }
}

/**
 * The ring around whatever has keyboard focus. It never shows on a mouse
 * click. Rows that fill their container draw it inside, where it isn't cut off.
 */
const focusRing = (theme: Theme, outlineOffset = 2) => ({
  '&.Mui-focusVisible': {
    outline: `2px solid ${theme.palette.text.primary}`,
    outlineOffset,
  },
});

/** Replaces MUI's own hover timing with the app's. */
const hoverTiming = (...properties: string[]) => ({
  transition: hoverTransition.leave(...properties),
  '&:hover': { transition: hoverTransition.enter(...properties) },
});

// Base theme options shared between light and dark modes
const baseThemeOptions: ThemeOptions = {
  typography: {
    // use apple ux font aka san francisco
    fontFamily: [
      '-apple-system',
      'BlinkMacSystemFont',
      'Helvetica Neue',
      'sans-serif',
    ].join(','),
    // @todo: audit usage of hX
    h1: {
      fontSize: '24px',
      fontWeight: 600,
    },
    h2: {
      fontSize: '20px',
      fontWeight: 600,
    },
    h3: {
      fontSize: '17px',
      fontWeight: 600,
    },
    body1: {
      fontSize: '14px',
      fontWeight: 400,
    },
    body2: {
      fontSize: '13px',
      fontWeight: 400,
      lineHeight: '16px',
      WebkitFontSmoothing: 'antialiased',
    },
  },
  shape: {
    borderRadius: 4,
  },
  components: {
    MuiButtonBase: {
      styleOverrides: {
        root: ({ theme }) => focusRing(theme),
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          variants: [
            {
              // White on MUI's own dark theme red is only 3.7:1.
              props: { color: 'error', variant: 'contained' },
              style: {
                backgroundColor: '#d32f2f',
                color: '#fff',
                '&:hover': { backgroundColor: '#b71c1c' },
              },
            },
          ],
          textTransform: 'none',
          ...hoverTiming(
            'background-color',
            'box-shadow',
            'border-color',
            'color',
          ),
        },
      },
    },
    MuiIconButton: {
      defaultProps: {
        disableRipple: true,
      },
      styleOverrides: {
        root: {
          backgroundColor: 'transparent',
          transition: hoverTransition.leave('background-color'),
          '&:hover': {
            backgroundColor: 'transparent',
            transition: hoverTransition.enter('background-color'),
          },
        },
      },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: ({ theme }) => ({
          ...hoverTiming('background-color'),
          ...focusRing(theme, -2),
        }),
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: ({ theme }) => focusRing(theme, -2),
      },
    },
    MuiSwitch: {
      styleOverrides: {
        // Settings rings the whole switch, not just its thumb.
        switchBase: { '&.Mui-focusVisible': { outline: 'none' } },
      },
    },
    MuiSlider: {
      styleOverrides: {
        // Only the halo is hover feedback. The thumb's travel keeps MUI's
        // timing, which the filled part of the track moves with.
        thumb: ({ theme }) => {
          const travel = theme.transitions.create(['left', 'bottom'], {
            duration: theme.transitions.duration.shortest,
          });
          const ring = focusRing(theme)['&.Mui-focusVisible'];
          return {
            // The ring stands in for MUI's faint halo.
            '&.Mui-focusVisible': { ...ring, boxShadow: 'none' },
            transition: `${hoverTransition.leave('box-shadow')}, ${travel}`,
            '&:hover': {
              transition: `${hoverTransition.enter('box-shadow')}, ${travel}`,
            },
          };
        },
      },
    },
  },
};

// Dark theme (default)
export const darkTheme = createTheme({
  ...baseThemeOptions,
  palette: {
    mode: 'dark',
    primary: {
      main: '#FFFFFF', // White
    },
    secondary: {
      main: '#666666', // Muted text
    },
    background: {
      default: '#000000', // Very dark background almost black
      paper: '#000000', // Slightly lighter for cards/dialogs
    },
    text: {
      primary: '#FFFFFF',
      secondary: '#AAAAAA',
    },
    divider: '#1A1A1A', // Subtle divider color
    tableStripe: '#020202', // tuned dark zebra contrast
    rowHover: 'rgba(255, 255, 255, 0.04)', // row under the pointer
    resizeLine: 'rgba(255, 255, 255, 0.25)', // drag-to-resize handle line
    // Side sheet elevation: each step up from the black app is lighter.
    sheet: '#0E0E0E',
    sheetGroup: '#1B1B1B',
    action: {
      active: '#FFFFFF',
      hover: 'rgba(255, 255, 255, 0.08)',
      selected: 'rgba(255, 255, 255, 0.16)',
      disabled: 'rgba(255, 255, 255, 0.3)',
      disabledBackground: 'rgba(255, 255, 255, 0.12)',
    },
    // Additional colors observed in the screenshot
    grey: {
      50: '#fafafa',
      100: '#f5f5f5',
      200: '#eeeeee',
      300: '#e0e0e0',
      400: '#bdbdbd',
      500: '#9e9e9e',
      600: '#757575',
      700: '#616161',
      800: '#424242',
      900: '#212121',
      A100: '#d5d5d5',
      A200: '#aaaaaa',
      A400: '#303030',
      A700: '#0D0D0D',
    },
  },
});

// Light theme
export const lightTheme = createTheme({
  ...baseThemeOptions,
  palette: {
    mode: 'light',
    primary: {
      main: '#000000', // Black
    },
    secondary: {
      main: '#666666', // Muted text
    },
    background: {
      default: '#FFFFFF', // Light background
      paper: '#FFFFFF', // Slightly darker for cards/dialogs
    },
    text: {
      primary: '#000000',
      secondary: '#666666',
    },
    rowHover: 'rgba(0, 0, 0, 0.04)', // row under the pointer
    resizeLine: 'rgba(0, 0, 0, 0.2)', // drag-to-resize handle line
    // Side sheet elevation: white groups raised off a light gray sheet.
    sheet: '#F2F2F2',
    sheetGroup: '#FFFFFF',
    tableStripe: '#F6F6F6', // light zebra stripe — pinned hex so rendering stays byte-exact over the white background
  },
});

export default darkTheme; // Export dark theme as default
