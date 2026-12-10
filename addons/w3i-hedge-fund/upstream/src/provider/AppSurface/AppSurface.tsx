import { Box } from '@mui/material'
import { PropsWithChildren } from 'react'

export function AppSurface({ children }: PropsWithChildren) {
  return (
    <Box
      sx={{
        position: 'relative',
        overflow: 'hidden',
        background: `
          radial-gradient(circle at 10% -4%, rgba(50, 112, 220, .14), transparent 32%),
          radial-gradient(circle at 94% 12%, rgba(113, 156, 226, .13), transparent 28%),
          linear-gradient(145deg, #dcecff 0%, #eef6ff 48%, #dbe8ff 100%)
        `,
        minHeight: '100vh',
        width: '100vw',
        '&::before': {
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          content: '""',
          opacity: .46,
          backgroundImage: `
            linear-gradient(rgba(32, 86, 216, .035) 1px, transparent 1px),
            linear-gradient(90deg, rgba(32, 86, 216, .035) 1px, transparent 1px)
          `,
          backgroundSize: '64px 64px',
          maskImage: 'linear-gradient(to bottom, black, transparent 76%)',
        },
      }}>
      {children}
    </Box>
  )
}
