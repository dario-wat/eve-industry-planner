import { createTheme } from '@mui/material';
import type {} from '@mui/lab/themeAugmentation';
import type {} from '@mui/x-data-grid/themeAugmentation';
import { uniqueId } from 'underscore';

const APP_BAR_HEIGHT = 40;

export type ColorMode = 'light' | 'dark';

export const COLOR_MODE_STORAGE_KEY = 'colorMode';

/** The translucent tints the grid paints on hovered and even rows. */
export function gridRowTints(mode: ColorMode) {
  const isDark = mode === 'dark';
  return {
    hover: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(220, 220, 220, .5)',
    stripe: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(240, 240, 240, .5)',
  };
}

export default function createAppTheme(mode: ColorMode = 'light') {
  const isDark = mode === 'dark';
  const pageBackground = isDark ? '#121212' : '#dcdcdc';
  const paperBackground = isDark ? '#1e1e1e' : '#fff';
  const { hover: gridHover, stripe: gridStripe } = gridRowTints(mode);
  const gridHeader = isDark ? '#1e3a5f' : '#e8f0fe';
  const gridHeaderBorder = isDark
    ? 'rgba(255, 255, 255, 0.16)'
    : '#7ea0c8';

  return createTheme({
    palette: {
      mode,
      background: {
        default: pageBackground,
        paper: paperBackground,
      },
    },
    mixins: {
      toolbar: {
        minHeight: APP_BAR_HEIGHT,
        '@media (min-width:0px) and (orientation: landscape)': {
          minHeight: APP_BAR_HEIGHT,
        },
        '@media (min-width:600px)': {
          minHeight: APP_BAR_HEIGHT,
        },
      },
      MuiDataGrid: {
        containerBackground: gridHeader,
        pinnedBackground: paperBackground,
      },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          // Sideways scrolling in wide tables would otherwise swipe the browser back a page.
          'html, body': { overscrollBehaviorX: 'none' },
        },
      },
      MuiToolbar: {
        styleOverrides: {
          root: {
            '@media all': {
              minHeight: APP_BAR_HEIGHT,
            },
          },
        },
      },
      MuiAppBar: {
        styleOverrides: {
          root: {
            height: APP_BAR_HEIGHT,
          },
        },
      },
      MuiTextField: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiSelect: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiAutocomplete: {
        defaultProps: {
          size: 'small',
        },
        styleOverrides: {
          // Outlined small otherwise stays 40px, and the label sits above the text.
          inputRoot: {
            '&.MuiOutlinedInput-root.MuiInputBase-sizeSmall': {
              paddingTop: 0,
              paddingBottom: 0,
              '& .MuiAutocomplete-input': {
                padding: '4px 4px 4px 8px',
              },
            },
          },
        },
      },
      MuiButton: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiLoadingButton: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiIconButton: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiToggleButton: {
        defaultProps: {
          size: 'small',
        },
        styleOverrides: {
          root: {
            // Selected fill is a transparent tint, so on the grey page it reads as grey.
            // These are that tint painted on white, matching the settings control.
            ...(!isDark && {
              backgroundColor: paperBackground,
              '&:hover': {
                backgroundColor: '#f6f6f6',
              },
              '&.Mui-selected': {
                backgroundColor: '#edf4fb',
                '&:hover': {
                  backgroundColor: '#e3effa',
                },
              },
            }),
            // Match the compact single-line fields (31px).
            '&.MuiToggleButton-sizeSmall': {
              height: 31,
              padding: '0 10px',
              boxSizing: 'border-box',
            },
          },
        },
      },
      MuiToggleButtonGroup: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            backgroundColor: paperBackground,
          },
          // MUI small is 40px. 4px of vertical padding brings a single-line field to 31px.
          input: {
            '.MuiInputBase-sizeSmall &:not(.MuiInputBase-inputMultiline)': {
              paddingTop: 4,
              paddingBottom: 4,
            },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          outlined: {
            '&.MuiInputLabel-sizeSmall:not(.MuiInputLabel-shrink)': {
              transform: 'translate(14px, 4px) scale(1)',
            },
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: {
            minHeight: 32,
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            backgroundColor: paperBackground,
            minHeight: 32,
            paddingTop: 4,
            paddingBottom: 4,
          },
        },
      },
      MuiDataGrid: {
        defaultProps: {
          autoHeight: true,
          density: 'compact',
          getRowId: (_) => uniqueId(),
          pageSizeOptions: [100],
          rowHeight: 40,
          // Compact density multiplies this by 0.7, so the header row is 32px.
          columnHeaderHeight: 46,
        },
        styleOverrides: {
          root: {
            backgroundColor: paperBackground,
            color: isDark ? '#fff' : 'rgba(0, 0, 0, 0.87)',
            ...(!isDark && { borderColor: gridHeaderBorder }),
            '& .MuiDataGrid-row:hover': {
              backgroundColor: `${gridHover} !important`,
            },
            '& .MuiDataGrid-virtualScrollerRenderZone': {
              '& .MuiDataGrid-row': {
                '&:nth-of-type(2n)': {
                  backgroundColor: gridStripe,
                },
              },
            },
            '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-container--top [role="row"]': {
              background: gridHeader,
              borderBottom: `1px solid ${gridHeaderBorder}`,
            },
            '& .MuiDataGrid-columnHeaderTitle': {
              fontWeight: 'bold',
            },
            '& .MuiDataGrid-footerContainer': {
              minHeight: 32,
            },
            // The pagination root scrolls when its content is even 1px too tall.
            '& .MuiTablePagination-root': {
              overflow: 'hidden',
            },
            '& .MuiTablePagination-toolbar': {
              minHeight: 32,
            },
          },
        },
      },
    },
  });
}
