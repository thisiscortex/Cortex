import type { EntityType } from './types';

// Shared entity-type → color mapping so the search UI's type tags and the
// force-directed graph view stay visually consistent.
export const ENTITY_TYPE_COLOR: Record<string, string> = {
  technology: 'var(--cortex-accent)',
  feature: 'var(--cortex-info)',
  component: 'var(--cortex-accent-soft)',
  person: 'var(--cortex-warning)',
  bug: 'var(--cortex-danger)',
  decision: 'var(--cortex-warning-strong)',
  api: 'var(--cortex-info)',
  project: 'var(--cortex-text-2)',
  // Files are the most common entity type, so they get their own hue: muted
  // grey is what unrecognized types fall back to, and the graph legend can't
  // tell two identical greys apart.
  file: 'var(--cortex-purple)',
};

// Canvas drawing APIs can't resolve CSS custom properties directly, so the
// graph uses the same semantic palette as literal hex values.
export const ENTITY_TYPE_HEX: Record<string, string> = {
  technology: '#19e08c',
  feature: '#93c5fd',
  component: '#5cf0b4',
  person: '#fde68a',
  bug: '#fca5a5',
  decision: '#f5a623',
  api: '#93c5fd',
  project: '#cfcfcf',
  file: '#c084fc',
};
