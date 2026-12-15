'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Download, ExternalLink } from 'lucide-react';
import { openExternalUrl } from '@/lib/browser-actions';
import { POSTIZ_DOCKER_STALE_CASK_MARKER } from '@/lib/postiz-shell';

const DOCKER_DESKTOP_DOWNLOAD_URL = 'https://www.docker.com/products/docker-desktop/';

export type DockerIssue = 'missing' | 'stopped';

/**
 * Classify a Docker failure by its wording. The first prefix of each pair is
 * Postiz/OpenBot's (lib/postiz-installer.ts); the second is the manifest
 * engine's preflight (lib/appstore/engine/preflight.ts), so every
 * docker-compose app gets the same fix. Both wordings are pinned by verifiers.
 */
export function dockerIssue(message?: string | null): DockerIssue | null {
  if (typeof message !== 'string') return null;
  if (message.startsWith('Docker is not installed')) return 'missing';
  if (message.startsWith('docker is not installed or is not on your PATH')) return 'missing';
  if (message.startsWith('Docker is installed, but the Docker engine is not running')) return 'stopped';
  if (message.startsWith('Docker is installed but not running')) return 'stopped';
  return null;
}

type DockerInstallOutcome = 'idle' | 'success' | 'error';
type DockerProbe = { autoInstallAvailable: boolean; supported: boolean; provider: 'homebrew' | null };

interface DockerInstallButtonProps {
  issue: DockerIssue;
  onDockerReady?: () => void;
  productName: string;
  /** Why an automatic start already failed, shown beside the manual button. */
  initialError?: string | null;
}

export function DockerInstallButton({ issue, onDockerReady, productName, initialError = null }: DockerInstallButtonProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');

  const aliveRef = useRef(true);
  const [probe, setProbe] = useState<DockerProbe | null>(null);
  const [installing, setInstalling] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [waitingForEngine, setWaitingForEngine] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState('');
  const [detail, setDetail] = useState('');
  const [outcome, setOutcome] = useState<DockerInstallOutcome>('idle');
  const [outcomeError, setOutcomeError] = useState<string | null>(initialError);

  useEffect(() => {
    aliveRef.current = true;
    fetch('/api/appstore/postiz-docker')
      .then((response) => response.json())
      .then((status) => {
        if (aliveRef.current) {
          setProbe({
            autoInstallAvailable: !!status.autoInstallAvailable,
            supported: !!status.supported,
            provider: status.provider === 'homebrew' ? 'homebrew' : null,
          });
        }
      })
      .catch(() => {
        if (aliveRef.current) setProbe({ autoInstallAvailable: false, supported: false, provider: null });
      });
    return () => { aliveRef.current = false; };
  }, []);

  const waitForDockerEngine = async () => {
    setWaitingForEngine(true);
    const deadline = Date.now() + 120_000;
    try {
      while (Date.now() < deadline) {
        if (!aliveRef.current) return;
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!aliveRef.current) return;
        const response = await fetch('/api/appstore/postiz-docker?probe=1');
        const status = await response.json().catch(() => null);
        if (status?.dockerReady) {
          onDockerReady?.();
          return;
        }
      }
      if (aliveRef.current) setOutcomeError('Docker Desktop is taking longer than expected to start. Try again once it finishes starting.');
    } finally {
      if (aliveRef.current) setWaitingForEngine(false);
    }
  };

  const runOperation = async (action: 'install' | 'repair') => {
    const setRunning = action === 'install' ? setInstalling : setRepairing;
    setRunning(true);
    setOutcome('idle');
    setOutcomeError(null);
    setProgress(0);
    setPhase('Starting…');
    setDetail('');
    try {
      const response = await fetch('/api/appstore/postiz-docker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `Could not start the Docker ${action}`);
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (!aliveRef.current) return;
        const poll = await fetch('/api/appstore/postiz-docker');
        const status = await poll.json().catch(() => null);
        if (!status) continue;
        setProgress(typeof status.progress === 'number' ? status.progress : 0);
        setPhase(typeof status.phase === 'string' ? status.phase : '');
        setDetail(typeof status.detail === 'string' ? status.detail : '');
        if (status.state === 'success') {
          setOutcome('success');
          if (action === 'install') void waitForDockerEngine();
          break;
        }
        if (status.state === 'error') {
          setOutcome('error');
          setOutcomeError(status.error || `Docker ${action} failed.`);
          break;
        }
      }
    } catch (error) {
      if (aliveRef.current) {
        setOutcome('error');
        setOutcomeError(error instanceof Error ? error.message : `Could not start the Docker ${action}`);
      }
    } finally {
      if (aliveRef.current) setRunning(false);
    }
  };

  const launchDocker = async () => {
    setLaunching(true);
    setOutcomeError(null);
    try {
      const response = await fetch('/api/appstore/postiz-docker', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'launch' }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not start Docker Desktop');
      void waitForDockerEngine();
    } catch (error) {
      if (aliveRef.current) setOutcomeError(error instanceof Error ? error.message : 'Could not start Docker Desktop');
    } finally {
      if (aliveRef.current) setLaunching(false);
    }
  };

  const canAutoInstall = probe?.autoInstallAvailable === true;
  const needsRepair = outcome === 'error' && !!outcomeError && outcomeError.includes(POSTIZ_DOCKER_STALE_CASK_MARKER);

  if (issue === 'stopped' && outcome !== 'success') {
    return <DockerCard error={outcomeError}><div className="docker-install-note">{waitingForEngine ? ui('waitingForDockerDesktopToFinishStarting') : 'Docker is installed, but its engine is not running yet.'}</div><div className="docker-install-actions"><button type="button" className="appstore-btn ghost" disabled={launching || waitingForEngine} onClick={() => void launchDocker()}><ExternalLink size={14} strokeWidth={2.2} />{launching ? ui('startingDocker') : waitingForEngine ? ui('waiting') : ui('startDocker')}</button></div></DockerCard>;
  }
  if (outcome === 'success') {
    return <DockerCard error={outcomeError}><div className="docker-install-note ok"><Check size={14} strokeWidth={2.6} />{waitingForEngine ? 'Docker Desktop installed — waiting for it to finish starting…' : 'Docker Desktop installed and opening. Finish its one-time setup window, then try again.'}</div></DockerCard>;
  }
  if (installing || repairing) {
    return <div className="docker-install-card"><div className="appstore-install-progress docker-install-progress"><div className="appstore-progress-head"><span>{progress >= 100 ? ui('finishingUp') : phase || ui('starting')}</span><span className="appstore-progress-pct">{Math.round(progress)}%</span></div><div className="appstore-progress-track" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}><div className="appstore-progress-fill" style={{ width: `${progress}%` }} /></div>{detail && <div className="docker-install-detail">{detail}</div>}</div></div>;
  }
  return <DockerCard error={outcome === 'error' ? outcomeError : null}><div className="docker-install-note">{needsRepair ? 'Docker’s Homebrew record is out of sync with what’s on disk. Fixing it needs your Mac password.' : `${productName} needs Docker to run locally.`}</div><div className="docker-install-actions">{needsRepair && canAutoInstall ? <button type="button" className="appstore-btn ghost" onClick={() => void runOperation('repair')}><Download size={14} strokeWidth={2.2} />{t('repairDockerAdminPassword')}</button> : canAutoInstall ? <button type="button" className="appstore-btn ghost" onClick={() => void runOperation('install')}><Download size={14} strokeWidth={2.2} />{t('installDockerHomebrew')}</button> : null}<button type="button" className="appstore-btn ghost" onClick={() => void openExternalUrl(DOCKER_DESKTOP_DOWNLOAD_URL)}><ExternalLink size={14} strokeWidth={2.2} />{canAutoInstall ? ui('downloadInstead') : ui('installDocker')}</button></div></DockerCard>;
}

function DockerCard({ children, error }: { children: React.ReactNode; error: string | null }) {
  return <div className="docker-install-card">{children}{error && <div className="docker-install-note warn">{error}</div>}</div>;
}
