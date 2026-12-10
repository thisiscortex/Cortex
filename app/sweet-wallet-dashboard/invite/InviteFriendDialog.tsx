'use client';

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { sweetInviteLink } from '@/lib/sweet-wallet-dashboard/invite-link';
import styles from './invite-friend.module.css';

type InviteFriendDialogProps = {
  referralCode: string;
  app: string;
  onClose: () => void;
};

// Electron main counts referral_link_generated from this beacon's success;
// this sandboxed window has no analytics SDK. The code itself is not sent.
function reportInviteEvent(action: 'shown' | 'copied', app: string) {
  const params = new URLSearchParams({ action, app });
  void fetch(`/api/appstore/sweet-wallet-dashboard/invite-event?${params}`, { method: 'POST', keepalive: true })
    .catch(() => { /* analytics is best-effort */ });
}

export function InviteFriendDialog({ referralCode, app, onClose }: InviteFriendDialogProps) {
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const [copied, setCopied] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const shownReportedRef = useRef(false);
  const inviteLink = sweetInviteLink(referralCode);

  useEffect(() => {
    let active = true;
    setQrUrl(null);
    setQrError(false);
    void QRCode.toDataURL(inviteLink, { width: 240, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => { if (active) setQrUrl(url); })
      .catch(() => { if (active) setQrError(true); });
    return () => { active = false; };
  }, [inviteLink]);

  useEffect(() => {
    if (shownReportedRef.current) return;
    shownReportedRef.current = true;
    reportInviteEvent('shown', app);
  }, [app]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      reportInviteEvent('copied', app);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="invite-title">
        <button ref={closeRef} type="button" className={styles.close} onClick={onClose} aria-label="Close invite dialog">×</button>
        <span className={styles.kicker}>Share Sweet Wallet</span>
        <h2 id="invite-title">Invite Friend</h2>
        <p>Send this link or let your friend scan the QR code to open Sweet Wallet with your referral code.</p>
        <div className={styles.qrFrame}>
          {qrUrl ? <img src={qrUrl} alt="QR code for your Sweet Wallet invite link" width={240} height={240} /> : qrError ? <span>QR code unavailable. You can still share the link below.</span> : <span>Preparing QR code…</span>}
        </div>
        <label htmlFor="sweet-invite-link">Invite deeplink</label>
        <input id="sweet-invite-link" readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} />
        <div className={styles.actions}>
          <span>Code: <strong>{referralCode}</strong></span>
          <button type="button" onClick={() => void copyLink()}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
      </section>
    </div>
  );
}
