/**
 * The markup ChatGPT writes into ordinary chat replies: the 69 layout/text
 * primitives of its renderer plus the components Cortex draws itself.
 */
import { OTHER_COMPONENT_TAGS } from './componentNames';

export const PRIMITIVE_TAGS = [
  'animate', 'animate-group', 'animate-item', 'badge', 'blockquote', 'bold', 'box', 'button', 'card',
  'carousel', 'carousel-item', 'carousel-media-item', 'caption', 'celebration', 'checkbox', 'chip-input',
  'code', 'col', 'date-picker', 'divider', 'favicon', 'flashcard-flip', 'flow', 'flow-item', 'form', 'grid',
  'grid-item', 'html-view', 'icon', 'image', 'input', 'italic', 'label', 'link', 'list', 'list-item',
  'loading', 'loading-block', 'loading-indicator', 'lottie', 'markdown', 'math', 'popover',
  'popover-content', 'popover-trigger', 'pressable', 'pulse-indicator', 'radio', 'radio-group', 'row',
  'search-image', 'segmented-control', 'select', 'shimmer-text', 'slider', 'spacer', 'strikethrough', 'svg',
  'table', 'table-cell', 'table-row', 'table-section', 'text', 'textarea', 'title', 'tooltip', 'transition',
  'underline', 'youtube',
] as const;

export const COMPONENT_TAGS = [
  'Entity', 'Cite', 'AsyncVideo', 'AsyncImage', 'MapWidgetV2', 'MapWidgetV3', 'LinkCard', 'Link', 'FileCite',
  'AsyncImageGroup', 'Rating', 'ProductCard', 'FollowUp', 'CodeBlock', 'WritingBlock', 'Chart', 'Graph', 'MemoryCite',
  // Written by the server projection for references that have no tag of their own.
  'CortexGraph', 'CortexSources', 'CortexFiles', 'CortexInteractive', 'CortexProgram', 'AppBlock',
] as const;

export const KNOWN_TAGS: ReadonlySet<string> = new Set([...PRIMITIVE_TAGS, ...COMPONENT_TAGS, ...OTHER_COMPONENT_TAGS, 'br']);

/** `:::writing{…}` … `:::`, ChatGPT's draft block. The colon keeps `<writing>` from matching. */
export const WRITING = ':writing';

/** Tags that sit inside a sentence; every other known tag is its own block. */
export const INLINE_TAGS: ReadonlySet<string> = new Set([
  'badge', 'bold', 'br', 'code', 'favicon', 'icon', 'italic', 'label', 'link', 'shimmer-text',
  'strikethrough', 'underline', 'tooltip', 'Entity', 'Cite', 'Link', 'FileCite', 'FollowUp', 'Rating',
]);

/** Written without a closing tag. */
export const VOID_TAGS: ReadonlySet<string> = new Set(['br', 'divider', 'spacer']);

/** Their content is data, never more markup. */
export const RAW_CONTENT_TAGS: ReadonlySet<string> = new Set(['code', 'CodeBlock', 'html-view', 'math', 'svg', 'AppBlock']);
