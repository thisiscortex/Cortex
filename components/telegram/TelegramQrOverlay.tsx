'use client';

import { AppOverlay } from '../NativeViewOcclusion';
import { useTranslations } from 'next-intl';

interface Props {
  qrDataUrl: string | null;
  onDismiss: () => void;
}

/**
 * The Telegram QR is a `tg://login?token=…` URL rendered server-side, so the
 * login token never reaches the renderer as anything but a picture. Telegram
 * expires these tokens quickly; the hook re-fetches, and this only draws.
 */
export default function TelegramQrOverlay({ qrDataUrl, onDismiss }: Props) {
  const t = useTranslations('telegram');
  return (
    <AppOverlay className="qr-overlay" onClick={onDismiss}>
      <div className="qr-card" onClick={(e) => e.stopPropagation()}>
        <div className="qr-title">{t('qrTitle')}</div>
        <div className="qr-subtitle">
          {t('qrSubtitle')}
        </div>
        {qrDataUrl
          ? <img src={qrDataUrl} alt={t('qrAlt')} className="qr-image" />
          : <div className="qr-placeholder">{t('qrGenerating')}</div>
        }
        <button className="qr-dismiss" onClick={onDismiss}>{t('btnDismiss')}</button>
      </div>
    </AppOverlay>
  );
}
