import type { MarkupAttrs, MarkupElement } from '@/lib/chatgpt-markup/parse';
import { color, gridColumns, styleFor } from '@/lib/chatgpt-markup/style';
import { OTHER_COMPONENT_TAGS } from '@/lib/chatgpt-markup/componentNames';
import { WRITING } from '@/lib/chatgpt-markup/tags';
import { plainState } from '@/lib/chatgpt-markup/widgets';
import { plainText, type MdNode } from './chatGptMarkupPlugin';

/** Only these elements and class names reach the page; styles come from `styleFor`. */
const CONTAINERS: Record<string, [string, string?]> = {
  row: ['div', 'cortex-gpt-row'],
  flow: ['div', 'cortex-gpt-row'],
  carousel: ['div', 'cortex-gpt-carousel'],
  grid: ['div', 'cortex-gpt-grid'],
  col: ['div', 'cortex-gpt-col'], 'grid-item': ['div', 'cortex-gpt-col'], 'carousel-item': ['div', 'cortex-gpt-col'],
  'carousel-media-item': ['div'], 'flow-item': ['div', 'cortex-gpt-col'],
  animate: ['div'], 'animate-group': ['div'], 'animate-item': ['div'], transition: ['div'], 'flashcard-flip': ['div'],
  markdown: ['div'], popover: ['div'], 'popover-content': ['div'], 'popover-trigger': ['div'], 'radio-group': ['div'],
  blockquote: ['blockquote'],
  list: ['ul'], 'list-item': ['li'], table: ['table'], 'table-row': ['tr'], 'table-cell': ['td'],
  bold: ['strong'], italic: ['em'], underline: ['u'], strikethrough: ['del'], label: ['span'],
  'shimmer-text': ['span'], tooltip: ['span'],
};
const TEXT: Record<string, [string, string?, ('text' | 'title')?]> = {
  title: ['h3', undefined, 'title'], text: ['p', undefined, 'text'], caption: ['p', 'cortex-gpt-caption', 'text'],
};

/** Controls Cortex cannot run: show their wording, nothing clickable. */
const CONTROLS = new Set(['button', 'pressable', 'input', 'textarea', 'select', 'checkbox', 'radio', 'chip-input', 'date-picker', 'slider', 'segmented-control']);
const HIDDEN = new Set(['celebration', 'favicon', 'html-view', 'loading', 'loading-block', 'loading-indicator', 'lottie', 'pulse-indicator', 'MemoryCite']);
/** Drawn by React components that receive the tag's attributes. */
const DRAWN = new Set([
  'Cite', 'AsyncVideo', 'AsyncImage', 'MapWidgetV2', 'MapWidgetV3', 'youtube', 'LinkCard', 'FileCite', 'AsyncImageGroup',
  'Rating', 'ProductCard', 'CortexGraph', 'CortexSources', 'CortexFiles',
  'CortexInteractive', 'CortexProgram', 'Chart',
]);
const OTHER = new Set(OTHER_COMPONENT_TAGS);
const CARD_WIDTH: Record<string, string> = { sm: '360px', md: '440px', lg: '560px' };
/** A `box` carrying any of these draws exactly as written instead of as a callout. */
const BOX_LAYOUT = ['padding', 'margin', 'background', 'border', 'radius', 'direction', 'gap', 'align', 'justify', 'width', 'height', 'size'];

const string = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
const firstString = (attrs: MarkupAttrs, ...keys: string[]) => keys.map(key => string(attrs[key])).find(Boolean) || '';
const webUrl = (value: unknown) => /^https?:\/\//i.test(string(value)) ? string(value) : '';

const text = (value: string): MdNode => ({ type: 'text', value });
const node = (hName: string, children: MdNode[], className?: string, style?: string, extra?: Record<string, unknown>): MdNode => ({
  type: 'cortexElement', children,
  data: { hName, hProperties: { ...(className ? { className: [className] } : {}), ...(style ? { style } : {}), ...extra } },
});
const drawn = (kind: string, attrs: unknown, children: MdNode[] = []) =>
  node('cortex-gpt', children, undefined, undefined, { kind, payload: JSON.stringify(attrs) });

export function mdastFor(element: MarkupElement, children: () => MdNode[]): MdNode | null {
  const { name, attrs } = element;
  const content = () => {
    if (element.children.length) return children();
    const value = firstString(attrs, 'value', 'text', 'content', 'label', 'title');
    return value ? [text(value)] : [];
  };

  if (name === 'br') return { type: 'break' };
  if (name === 'divider') return { type: 'thematicBreak' };
  if (HIDDEN.has(name)) return null;
  if (name === 'spacer') return node('div', [], undefined, styleFor(attrs) || 'flex:1');
  if (name === 'svg') {
    const body = plainText(element.children);
    return body.trim() && !body.includes('{#') ? drawn('svg', { attrs, body }) : null;
  }
  if (name === 'Entity') {
    const value = firstString(attrs, 'value', 'name') || plainText(element.children);
    return value ? node('span', [text(value)], 'cortex-gpt-entity') : null;
  }
  if (name === WRITING) return drawn('writing', attrs, children());
  if (name === 'WritingBlock') {
    const written = firstString(attrs, 'content') || plainText(element.children).trim();
    return drawn('writing', { ...attrs, body: written }, element.children.length ? children() : [text(written)]);
  }
  // A small HTML app: it runs in the same isolated frame as a transcript widget; it is never printed as code.
  if (name === 'AppBlock') {
    const html = plainText(element.children).trim();
    return html ? drawn('appblock', { title: firstString(attrs, 'title'), id: firstString(attrs, 'app_block_id'), html }) : drawn('other', { name: 'App', value: firstString(attrs, 'title') });
  }
  // ChatGPT's own graph tag carries the same expressions as the `CortexGraph` projection.
  if (name === 'Graph') return drawn('CortexGraph', { data: { expressions: attrs.expressions, points: attrs.points } });
  if (DRAWN.has(name)) return drawn(name, attrs);
  if (name === 'code' || name === 'CodeBlock') {
    const value = (element.children.length ? plainText(element.children) : firstString(attrs, 'value', 'content')).replace(/^\n|\n\s*$/g, '');
    const lang = firstString(attrs, 'language', 'lang') || undefined;
    return name === 'CodeBlock' || value.includes('\n') ? { type: 'code', value, lang, data: undefined } as MdNode : { type: 'inlineCode', value };
  }
  if (name === 'math') {
    const value = plainText(element.children).trim() || firstString(attrs, 'value', 'latex');
    return value ? drawn('math', { value, display: attrs.display === 'block' }) : null;
  }
  if (name === 'link' || name === 'Link') {
    const resolved = (attrs.resolved || {}) as MarkupAttrs;
    const url = webUrl(resolved.url ?? attrs.href ?? attrs.url);
    const written = content();
    const label = written.length ? written : [firstString(resolved, 'title') || url].filter(Boolean).map(text);
    return url ? { type: 'link', url, children: label } as MdNode : node('span', label);
  }
  if (name === 'FollowUp') {
    const value = firstString(attrs, 'value', 'query') || plainText(element.children);
    return value ? node('span', [text(`↳ ${value}`)], 'cortex-gpt-followup') : null;
  }
  if (name === 'image' || name === 'search-image') {
    const url = webUrl(attrs.src ?? attrs.url);
    const alt = firstString(attrs, 'alt', 'query');
    return url ? { type: 'image', url, alt } as MdNode : alt ? node('p', [text(alt)], 'cortex-gpt-caption') : null;
  }
  if (name === 'table-section') return node(attrs.type === 'header' ? 'thead' : 'tbody', children());
  if (name === 'badge') {
    const fill = color(attrs.color ?? attrs.variant, 'fill');
    const ink = color(attrs.color ?? attrs.variant);
    return node('span', content(), 'cortex-gpt-chip', fill && ink ? `background:${fill};color:${ink};border-color:transparent` : '');
  }
  if (name === 'radio-group') {
    // The options are the `<radio value="…">label</radio>` children; a group with a handler becomes a live control.
    const options = element.children.flatMap(child => typeof child === 'object' && child.name === 'radio' && child.attrs.value !== undefined
      ? [{ value: child.attrs.value, label: plainText(child.children).trim() || String(child.attrs.value) }] : []);
    const handler = string(attrs.onChange);
    if (handler && options.length && !/^\(\)\s*=>\s*GenUI\./.test(handler)) return drawn('control', { name, handler, value: attrs.value, options });
    return node('div', content(), 'cortex-gpt-col');
  }
  if (CONTROLS.has(name)) {
    // Inside a live program a control with a handler works; elsewhere it falls back to its label.
    const handler = string(name === 'button' || name === 'pressable' ? attrs.onClick : attrs.onChange);
    if (handler && !/^\(\)\s*=>\s*GenUI\./.test(handler)) {
      const { onChange, onClick, ...rest } = attrs;
      return drawn('control', {
        name, handler, label: firstString(attrs, 'label', 'placeholder', 'title'), value: rest.value, checked: rest.checked,
        min: rest.min, max: rest.max, step: rest.step, lineThrough: rest.lineThrough, inputType: rest.inputType, placeholder: rest.placeholder, options: rest.options, block: rest.block === true, solid: rest.variant === 'solid' || rest.variant === undefined && rest.color === undefined,
      }, element.children.length ? children() : []);
    }
    if (name === 'segmented-control') return node('div', content(), 'cortex-gpt-row');
    const label = element.children.length ? children() : [firstString(attrs, 'label', 'value', 'placeholder', 'title')].filter(Boolean).map(text);
    if (!label.length) return null;
    // `onClick={()=>GenUI.openUrl("…")}` is the one handler that is just a link.
    const target = webUrl(/^\(\)\s*=>\s*GenUI\.openUrl\(\s*["']([^"']+)["']\s*\)$/.exec(string(attrs.onClick))?.[1]);
    if (target) return node('span', [{ type: 'link', url: target, children: label } as MdNode], 'cortex-gpt-chip');
    // A pressable is a whole clickable surface, often a card; keep its layout.
    if (name === 'pressable') return node('div', label, 'cortex-gpt-col', styleFor(attrs));
    return node('span', label, 'cortex-gpt-chip');
  }
  if (name === 'card') {
    const width = CARD_WIDTH[string(attrs.size)];
    return node('aside', content(), 'cortex-gpt-card', [width ? `max-width:${width}` : '', styleFor({ ...attrs, size: undefined })].filter(Boolean).join(';'));
  }
  if (name === 'box' || name === 'form') {
    return BOX_LAYOUT.some(key => attrs[key] !== undefined)
      ? node('div', content(), 'cortex-gpt-col', styleFor(attrs))
      : node('aside', content(), 'cortex-markdown-box', styleFor(attrs));
  }
  if (TEXT[name]) {
    const [tag, className, kind] = TEXT[name];
    return node(tag, content(), className, styleFor(attrs, kind));
  }
  if (name === 'table') {
    // Rows written straight under a table need the body HTML would otherwise insert itself.
    const rows = children();
    const grouped = (child: MdNode) => ['thead', 'tbody', 'tfoot'].includes(String((child as { data?: { hName?: string } }).data?.hName));
    return node('table', rows.some(grouped) ? rows : [node('tbody', rows)], 'cortex-gpt-table');
  }
  if (name === 'icon') {
    const ink = color(attrs.color);
    return string(attrs.name) ? drawn('icon', { name: attrs.name, size: attrs.size, ...(ink ? { color: ink } : {}) }) : null;
  }
  if (name === 'table-cell') {
    const align = { end: 'right', start: 'left', center: 'center' }[string(attrs.align)];
    return node('td', content(), undefined, [align ? `text-align:${align}` : '', styleFor(attrs)].filter(Boolean).join(';'));
  }
  if (CONTAINERS[name]) {
    const [tag, className] = CONTAINERS[name];
    const style = [name === 'grid' ? gridColumns(attrs.columns) : '', styleFor(attrs)].filter(Boolean).join(';');
    return node(tag, content(), className, style);
  }
  if (OTHER.has(name)) {
    if (element.children.length) return node('div', children());
    const value = firstString(attrs, 'value', 'title', 'text', 'content', 'label', 'query', 'name');
    // The model's own props and the state ChatGPT resolved both feed the widget.
    const { resolved, ...props } = attrs;
    return drawn('other', { name, value, data: { ...(plainState(props) as object), ...(plainState(resolved) as object) } });
  }
  return node('div', content());
}
