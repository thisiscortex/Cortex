import { createContext } from 'react';
import { FolderTree, Paperclip, Shield, SlidersHorizontal, Wrench, type LucideIcon } from 'lucide-react';

export const COMPOSER_MENU_SECTIONS = ['attachments', 'permissions', 'workflow', 'tools', 'project'] as const;
export type ComposerMenuSection = typeof COMPOSER_MENU_SECTIONS[number];
export type ComposerMenuHosts = Partial<Record<ComposerMenuSection, HTMLDivElement | null>>;
export type ComposerMenuRefs = Record<ComposerMenuSection, (node: HTMLDivElement | null) => void>;

export const ComposerMenuContext = createContext<ComposerMenuHosts | null>(null);

/** Heading icon per section; the tone maps to a color token in composer-more.module.css. */
export const COMPOSER_MENU_SECTION_STYLE: Record<ComposerMenuSection, { icon: LucideIcon; tone: 'info' | 'warning' | 'purple' | 'accent' | 'teal' }> = {
  attachments: { icon: Paperclip, tone: 'info' },
  permissions: { icon: Shield, tone: 'warning' },
  workflow: { icon: SlidersHorizontal, tone: 'purple' },
  tools: { icon: Wrench, tone: 'accent' },
  project: { icon: FolderTree, tone: 'teal' },
};
