'use client';

import { useEffect, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';

/**
 * The Obsidian "open this vault" control, with the self-healing install flow.
 *
 * In the packaged app it first checks whether Obsidian is installed; when it
 * isn't (and the OS supports an unattended install) it offers to download and
 * set it up, showing live progress, then opens the vault. Shared by the
 * Knowledge Graph page and the per-conversation graph popup so both have
 * identical UI and behavior.
 */

// Turns an install-progress event from the main process into a short label.
export function installLabel(phase: string, t: any): string {
  switch (phase) {
    case 'resolving':
      return t('phaseResolving');
    case 'download':
      return t('phaseDownload');
    case 'installing':
    case 'mount':
    case 'copy':
    case 'run-installer':
    case 'waiting':
      return t('phaseInstalling');
    case 'cleanup':
      return t('phaseCleanup');
    case 'done':
      return t('phaseDone');
    default:
      return t('phaseWorking');
  }
}

// Maps a phase (and download percent) onto a monotonically-rising 0–100 value so
// the progress bar keeps advancing across download → install → done. Download is
// the bulk of the wait, so it owns the widest band.
export function installProgressPercent(phase: string, percent?: number | null): number {
  switch (phase) {
    case 'resolving':
      return 4;
    case 'download':
      return 4 + Math.round(Math.max(0, Math.min(100, percent ?? 0)) * 0.82); // 4–86
    case 'installing':
    case 'run-installer':
    case 'waiting':
      return 90;
    case 'mount':
      return 88;
    case 'copy':
      return 94;
    case 'cleanup':
      return 97;
    case 'done':
      return 100;
    default:
      return 8;
  }
}

export default function ObsidianVaultButton({ vaultDir }: { vaultDir: string }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('obsidian');
  const [openError, setOpenError] = useState<string | null>(null);
  // null = unknown (not yet checked, or plain-browser context).
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [opening, setOpening] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installPhase, setInstallPhase] = useState('resolving');
  const [installPercent, setInstallPercent] = useState(0);

  const nativeObsidian = window.claudeSessions?.obsidian;

  // In the packaged app, learn up front whether Obsidian is present so the
  // button can offer to install it instead of failing on click.
  useEffect(() => {
    let active = true;
    nativeObsidian?.status?.().then((res) => {
      if (active) setInstalled(res.installed);
    }).catch(() => {
      /* status is best-effort; leave as unknown */
    });
    return () => { active = false; };
  }, [nativeObsidian]);

  const openObsidian = async () => {
    setOpenError(null);
    // Inside the packaged app, let Electron open Obsidian with the vault path.
    // The main process uses the URL scheme first and keeps a platform fallback.
    const native = window.claudeSessions?.openInObsidian;
    if (native) {
      setOpening(true);
      try {
        if (await native(vaultDir)) return;
        setOpenError('Could not launch Obsidian — is it installed? You can open the vault folder manually (File → Open vault).');
      } catch {
        setOpenError('Could not launch Obsidian — is it installed? You can open the vault folder manually (File → Open vault).');
      } finally {
        setOpening(false);
      }
      return;
    }
    // Plain-browser context: the OS handles the obsidian:// scheme directly if
    // Obsidian is installed, but only for a vault it has already opened once.
    window.location.href = `obsidian://open?path=${encodeURIComponent(vaultDir)}`;
  };

  const installObsidian = async () => {
    if (!nativeObsidian?.install || installing) return;
    setOpenError(null);
    setInstalling(true);
    setInstallPhase('resolving');
    setInstallPercent(installProgressPercent('resolving'));
    const unsubscribe = nativeObsidian.onInstallProgress?.(({ phase, percent }) => {
      if (phase === 'error') return; // The rejected install() call surfaces the message.
      setInstallPhase(phase);
      setInstallPercent((prev) => Math.max(prev, installProgressPercent(phase, percent)));
    });
    try {
      const result = await nativeObsidian.install();
      if (result.installed) {
        setInstalled(true);
        await openObsidian();
      } else if (result.unsupported) {
        setOpenError('Automatic install isn’t supported on this OS. Opened the Obsidian download page in your browser.');
      } else if (!result.busy) {
        setOpenError(result.error
          ? `Could not install Obsidian: ${result.error}`
          : 'Could not install Obsidian. Please try again or install it manually from obsidian.md.');
      }
    } catch {
      setOpenError('Could not install Obsidian. Please try again or install it manually from obsidian.md.');
    } finally {
      unsubscribe?.();
      setInstalling(false);
    }
  };

  // Offer installation only when we're in the app AND have confirmed it's absent.
  const needsInstall = installed === false && !!nativeObsidian?.install;

  if (installing) {
    return (
      <div className="appstore-install-progress obsidian-vault-progress">
        <div className="appstore-progress-head">
          <span>{installPercent >= 100 ? ui('finishingUp') : installLabel(installPhase, t)}</span>
          <span className="appstore-progress-pct">{Math.round(installPercent)}%</span>
        </div>
        <div
          className="appstore-progress-track"
          role="progressbar"
          aria-label={t('ariaInstalling')}
          aria-valuenow={Math.round(installPercent)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="appstore-progress-fill" style={{ width: `${installPercent}%` }} />
        </div>
      </div>
    );
  }

  return (
    <div className="obsidian-vault-btn">
      {needsInstall ? (
        <button type="button" className="appstore-btn install" onClick={installObsidian}>
          <Download size={13} strokeWidth={2.4} aria-hidden="true" />
          {ui('installObsidian')}
        </button>
      ) : (
        <button type="button" className="appstore-btn ghost" onClick={openObsidian} disabled={opening}>
          <ExternalLink size={13} strokeWidth={2.2} aria-hidden="true" />
          {opening ? t('btnOpening') : t('btnOpen')}
        </button>
      )}
      {needsInstall && (
        <span className="obsidian-vault-hint">{t('hintUninstalled')}</span>
      )}
      {openError && <span className="obsidian-vault-error">{openError}</span>}
    </div>
  );
}
