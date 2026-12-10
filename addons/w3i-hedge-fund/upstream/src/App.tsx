import Header from './components/Header/Header'
import { AppSurface } from './provider/AppSurface/AppSurface'
import Home from './screens/Home/Home'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import CssBaseline from '@mui/material/CssBaseline'

import '@fontsource/poppins'
import '@fontsource/poppins/600.css'
import '@fontsource/poppins/700.css'

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#2056d8', contrastText: '#ffffff' },
    secondary: { main: '#5c6bc0' },
    success: { main: '#17865b' },
    warning: { main: '#b96b00' },
    error: { main: '#cb4154' },
    background: { default: '#eaf3fd', paper: '#ffffff' },
    text: { primary: '#15233a', secondary: '#607188' },
  },
  shape: { borderRadius: 14 },
  typography: {
    fontFamily: `'Poppins', sans-serif`,
    button: { textTransform: 'none', fontWeight: 700 },
    h4: { letterSpacing: '-0.04em' },
    h5: { letterSpacing: '-0.03em' },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          backgroundColor: '#eaf3fd',
          scrollbarColor: '#a9c5e9 #eaf3fd',
        },
        '::selection': { backgroundColor: 'rgba(32, 86, 216, .2)' },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 12, boxShadow: 'none' },
        containedPrimary: {
          background: 'linear-gradient(135deg, #3474eb 0%, #2056d8 100%)',
        },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          borderColor: 'rgba(54, 89, 123, .16)',
          color: '#607188',
          textTransform: 'none',
          fontWeight: 700,
          '&.Mui-selected': {
            color: '#1747bd',
            backgroundColor: 'rgba(32, 86, 216, .1)',
            borderColor: 'rgba(32, 86, 216, .34)',
          },
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          backgroundColor: 'rgba(255, 255, 255, .82)',
          '& fieldset': { borderColor: 'rgba(54, 89, 123, .18)' },
          '&:hover fieldset': { borderColor: 'rgba(32, 86, 216, .4)' },
        },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: { borderRadius: 12, border: '1px solid rgba(54, 89, 123, .12)' },
      },
    },
  },
})

function App() {
  return (
    <ThemeProvider theme={theme}>
      <AppSurface>
        <CssBaseline />
        <Header />
        <Home />
      </AppSurface>
    </ThemeProvider>
  )
}

export default App
