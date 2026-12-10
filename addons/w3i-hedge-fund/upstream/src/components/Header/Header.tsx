import {
  Box,
  Typography,
  Paper,
  Container,
  Chip,
} from '@mui/material'
import w3iLogo from '../../assets/images/w3i-logo.png'

export default function HeaderNav() {
  return (
    <Container maxWidth="lg" sx={{ position: 'relative', zIndex: 1, pt: { xs: 1.1, md: 1.6 } }}>
      <Paper
        elevation={0}
        sx={{
          borderRadius: 3,
          px: { xs: 1.4, sm: 1.8 },
          py: .9,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          background: 'rgba(255, 255, 255, .82)',
          border: '1px solid rgba(54, 89, 123, .12)',
          boxShadow: '0 12px 32px rgba(49, 91, 143, .09)',
          backdropFilter: 'blur(14px)',
          mb: { xs: 1.1, md: 1.4 },
        }}>
        <Box display="flex" alignItems="center" gap={1.5}>
          <Box
            component="img"
            src={w3iLogo}
            alt="W3I"
            sx={{ width: { xs: 52, sm: 60 }, height: 34, objectFit: 'contain' }}
          />
          <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
            <Typography variant="body1" fontWeight={800} lineHeight={1.1}>
              W3I Hedge Fund
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Hyperliquid portfolio console
            </Typography>
          </Box>
        </Box>
        <Box display="flex" alignItems="center" gap={1}>
          <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'primary.main', boxShadow: '0 0 12px rgba(32,86,216,.48)' }} />
          <Chip
            label="MetaMask · self-custody"
            size="small"
            variant="outlined"
            sx={{ borderColor: 'rgba(32,86,216,.2)', color: 'text.secondary' }}
          />
        </Box>
      </Paper>
    </Container>
  )
}
