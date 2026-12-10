'use client';

// Step 4 of the release studio: release size as three tiles that show the
// version each would publish, then what this release builds and how it is
// signed (BuildOptions), then a one-line summary and the check. Data and API
// calls stay with BuilderApp; this only arranges what it is given.

import { ArrowRight, Bandage, Loader2, Sparkles, Tag, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BuildOptions, type BuildToggle, type MacArchControl, type SigningControl } from './BuildOptions';
import builder from './builder.module.css';
import styles from './studio.module.css';
import type { BuilderCandidate } from './types';

export type ReleaseKind = 'patch' | 'minor' | 'major';

const SIZE_ICONS = { patch: Bandage, minor: Sparkles, major: TriangleAlert } as const;

/** The version a release size would publish after `latestTag`, for the tiles
 *  that are not selected; the selected one shows the server's candidate. */
export function previewTag(latestTag: string | null, kind: ReleaseKind): string | null {
  if (!latestTag) return null;
  const match = /^(.*?)(\d+)\.(\d+)\.(\d+)$/.exec(latestTag);
  if (!match) return null;
  const [, prefix, major, minor, patch] = match;
  const [ma, mi, pa] = [Number(major), Number(minor), Number(patch)];
  if (kind === 'major') return `${prefix}${ma + 1}.0.0`;
  if (kind === 'minor') return `${prefix}${ma}.${mi + 1}.0`;
  return `${prefix}${ma}.${mi}.${pa + 1}`;
}

interface ReleaseSetupStepProps {
  sizes: { id: ReleaseKind; title: string; hint: string }[];
  bump: ReleaseKind;
  onBump: (kind: ReleaseKind) => void;
  candidate: BuilderCandidate | null;
  windowsHost: boolean;
  /** CPU architectures the macOS build covers for this target. */
  macArchs: string;
  arch: MacArchControl;
  dmg: BuildToggle & { locked?: boolean };
  windows: BuildToggle & { repo: string | null; hint?: string; info?: string };
  /** Windows host only: macOS on GitHub Actions. */
  macos: BuildToggle;
  signing: SigningControl;
  store?: React.ComponentProps<typeof BuildOptions>['store'];
  onContinue: () => void;
}

export function ReleaseSetupStep({
  sizes, bump, onBump, candidate, windowsHost, macArchs, arch, dmg, windows, macos, signing, store, onContinue,
}: ReleaseSetupStepProps) {
  const t = useTranslations('cortexBuilder');
  const currentTag = candidate && candidate.kind === bump ? candidate.tag : null;
  // One line of what the check will look at: version · platforms · signing.
  const platforms = [
    windowsHost ? 'Windows' : arch.supported && arch.value !== 'both' ? `macOS (${macArchs})` : 'macOS',
    ...(!windowsHost && dmg.supported && dmg.on ? ['DMG'] : []),
    ...(!windowsHost && windows.supported && windows.on ? ['Windows'] : []),
    ...(windowsHost && macos.supported && macos.on ? ['macOS'] : []),
  ].join(' + ');
  const summary = [
    currentTag || '…',
    platforms,
    ...(signing.supported ? [signing.on ? t('signedShort') : t('unsignedShort')] : []),
  ].join(' · ');

  return (
    <section className={builder.section}>
      {/* The step head's ⓘ already explains how the version is derived. */}
      <div className={styles.label}>{t('setupSizeLabel')}</div>
      <div className={styles.tiles} role="radiogroup" aria-label={t('setupSizeLabel')}>
        {sizes.map((size) => {
          const Icon = SIZE_ICONS[size.id];
          const selected = bump === size.id;
          const version = selected ? currentTag : previewTag(candidate?.latestTag ?? null, size.id);
          return (
            <button
              key={size.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`${styles.tile}${selected ? ` ${styles.tileOn}` : ''}`}
              title={size.hint}
              onClick={() => onBump(size.id)}
            >
              <Icon size={20} aria-hidden />
              {size.title}
              <span className={styles.tileVersion}>
                {version || (selected ? <Loader2 size={11} className={builder.spinner} aria-hidden /> : '—')}
              </span>
            </button>
          );
        })}
      </div>

      <BuildOptions windowsHost={windowsHost} macArchs={macArchs} arch={arch} dmg={dmg} windows={windows} macos={macos} signing={signing} store={store} />

      <div className={styles.footer}>
        <span className={styles.footerSummary}>
          <Tag size={12} aria-hidden /> {summary}
        </span>
        <button type="button" className={`${builder.button} ${builder.primary}`} onClick={onContinue}>
          {t('setupContinue')} <ArrowRight size={14} aria-hidden />
        </button>
      </div>
    </section>
  );
}
