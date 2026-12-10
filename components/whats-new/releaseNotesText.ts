import type { Localized, ReleaseNote } from '@/lib/release-notes';

export const KIND_ORDER = ['new', 'improved', 'fixed'] as const;

export function pickLocalized(text: Localized, locale: string): string {
  if (typeof text === 'string') return text;
  return text[locale] ?? text[locale.split('-')[0]] ?? text.en;
}

/** Plain text for the clipboard: the same grouping as the dialog, one "- " bullet per item. */
export function releaseNotesToText(options: {
  releases: ReleaseNote[];
  locale: string;
  heading: string;
  kindLabels: Record<(typeof KIND_ORDER)[number], string>;
  versionLabel: (tag: string) => string;
}): string {
  const { releases, locale, heading, kindLabels, versionLabel } = options;
  const lines: string[] = [heading];
  for (const release of releases) {
    if (releases.length > 1 || release.title) {
      lines.push('', `${releases.length > 1 ? versionLabel(release.tag) : ''}${release.title ? ` ${pickLocalized(release.title, locale)}` : ''}`.trim());
    }
    for (const kind of KIND_ORDER) {
      const items = release.items.filter((item) => item.kind === kind);
      if (!items.length) continue;
      lines.push('', kindLabels[kind], ...items.map((item) => `- ${pickLocalized(item.text, locale)}`));
    }
  }
  return `${lines.join('\n')}\n`;
}
