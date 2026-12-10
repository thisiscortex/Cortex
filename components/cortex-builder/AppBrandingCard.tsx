'use client';

// "App name & logo" in the release studio's Sync step. The user renames and
// re-icons the app they build; the server writes it into the Develop source
// (lib/builder/app-branding.ts), so the sync below pushes it and the next
// release builds it. Feature panel: owns its GET/POST to /api/builder/branding.

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ImageUp, Loader2, Palette, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './appBranding.module.css';

const HEADERS = { 'x-cortex-builder-ui': '1', 'Content-Type': 'application/json' };
const NAME_MAX = 40;
const LOGO_MIN_PX = 512;
const LOGO_MAX_BYTES = 5 * 1024 * 1024;

interface Branding {
  supported: boolean;
  name: string | null;
  logo: string | null;
}

interface Props {
  /** Reloads the current values when the target or its source changes. */
  targetId: string;
  sourceCommit: string | null;
  disabled: boolean;
  /** Called after a save so the studio re-reads the source's changed files. */
  onSaved: () => void;
}

async function request<T>(init?: RequestInit): Promise<T> {
  const res = await fetch('/api/builder/branding', { ...init, headers: HEADERS, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`);
  return body as T;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

function imageSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('The file is not a readable image'));
    image.src = src;
  });
}

export function AppBrandingCard({ targetId, sourceCommit, disabled, onSaved }: Props) {
  const t = useTranslations('cortexBuilder');
  const [current, setCurrent] = useState<Branding | null>(null);
  const [name, setName] = useState('');
  const [logo, setLogo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const { branding } = await request<{ branding: Branding }>();
      setCurrent(branding);
      setName(branding.name || '');
      setLogo(null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => { void load(); }, [load, targetId, sourceCommit]);

  if (!current?.supported) {
    return error ? <div className={styles.error} role="alert"><TriangleAlert size={14} aria-hidden /> {error}</div> : null;
  }

  const trimmed = name.trim().replace(/\s+/g, ' ');
  const nameChanged = trimmed !== (current.name || '');
  const canSave = !busy && !disabled && trimmed.length > 0 && (nameChanged || logo !== null);

  async function chooseLogo(file: File | undefined) {
    if (!file) return;
    setSaved(null);
    try {
      if (file.type !== 'image/png') throw new Error(t('brandLogoNotPng'));
      if (file.size > LOGO_MAX_BYTES) throw new Error(t('brandLogoTooLarge'));
      const url = await readAsDataUrl(file);
      const size = await imageSize(url);
      if (size.width !== size.height || size.width < LOGO_MIN_PX) {
        throw new Error(t('brandLogoSize', { width: size.width, height: size.height, min: LOGO_MIN_PX }));
      }
      setLogo(url);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const body: Record<string, string> = {};
      if (nameChanged) body.name = trimmed;
      if (logo) body.logo = logo;
      const result = await request<{ branding: Branding; changed: string[] }>({ method: 'POST', body: JSON.stringify(body) });
      setCurrent(result.branding);
      setName(result.branding.name || '');
      setLogo(null);
      setSaved(result.changed.length);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const preview = logo || current.logo;

  return (
    <div className={styles.card} data-testid="builder-app-branding">
      <div className={styles.head}>
        <button
          type="button"
          className={styles.logo}
          onClick={() => fileInput.current?.click()}
          disabled={busy || disabled}
          aria-label={t('brandChooseLogo')}
          title={t('brandChooseLogo')}
        >
          {preview ? <img src={preview} alt="" /> : <Palette size={22} aria-hidden />}
          <span className={styles.logoOverlay}><ImageUp size={16} aria-hidden /></span>
        </button>
        <div className={styles.headText}>
          <div className={styles.eyebrow}>{t('brandEyebrow')}</div>
          <h3 className={styles.title}>{t('brandTitle')}</h3>
          <p className={styles.sub}>{t('brandSub')}</p>
        </div>
      </div>

      <div className={styles.row}>
        <label className={styles.field}>
          <span className={styles.label}>{t('brandNameLabel')}</span>
          <input
            value={name}
            maxLength={NAME_MAX}
            onChange={(event) => { setName(event.target.value); setSaved(null); }}
            disabled={busy || disabled}
            spellCheck={false}
            aria-describedby="builder-brand-name-hint"
          />
          <span id="builder-brand-name-hint" className={styles.hint}>{t('brandNameHint')}</span>
        </label>
        <div className={styles.field}>
          <span className={styles.label}>{t('brandLogoLabel')}</span>
          <button type="button" className={styles.secondary} onClick={() => fileInput.current?.click()} disabled={busy || disabled}>
            <ImageUp size={14} aria-hidden /> {logo ? t('brandLogoPicked') : t('brandChooseLogo')}
          </button>
          <span className={styles.hint}>{t('brandLogoHint', { min: LOGO_MIN_PX })}</span>
          <input
            ref={fileInput}
            type="file"
            accept="image/png"
            hidden
            data-testid="builder-app-branding-file"
            onChange={(event) => { void chooseLogo(event.target.files?.[0]); }}
          />
        </div>
      </div>

      {error ? <div className={styles.error} role="alert"><TriangleAlert size={14} aria-hidden /> {error}</div> : null}
      {saved !== null ? (
        <div className={styles.saved} role="status"><CheckCircle2 size={14} aria-hidden /> {t('brandSaved', { count: saved })}</div>
      ) : null}

      <div className={styles.actions}>
        {nameChanged || logo ? (
          <button type="button" className={styles.ghost} disabled={busy} onClick={() => { setName(current.name || ''); setLogo(null); setError(null); }}>
            {t('brandDiscard')}
          </button>
        ) : null}
        <button type="button" className={styles.primary} disabled={!canSave} onClick={() => { void save(); }}>
          {busy ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <CheckCircle2 size={14} aria-hidden />}
          {t('brandSave')}
        </button>
      </div>
    </div>
  );
}
