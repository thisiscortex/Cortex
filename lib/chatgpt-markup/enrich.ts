/**
 * Server projection for ChatGPT components whose data lives beside the reply:
 * writes resolved sources, videos and map points into the tags the transcript
 * renders. Stored conversations are never modified.
 */
import { scanTags } from './parse';
import { OTHER_COMPONENT_TAGS } from './componentNames';
import { hideTemplates } from './template';
import { plainState } from './widgets';

type Row = Record<string, unknown>;
export interface Source { url: string; title?: string }
export type SourceIndex = Map<string, Source>;

const row = (value: unknown): Row | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;
const webUrl = (value: unknown) => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';

/** Walks bounded provider metadata, visiting every object once. */
function walk(value: unknown, visit: (item: Row) => void, budget = { left: 20_000 }, depth = 0): void {
  if (budget.left-- <= 0 || depth > 8 || value === null || typeof value !== 'object') return;
  if (!Array.isArray(value)) visit(value as Row);
  for (const child of Object.values(value)) walk(child, visit, budget, depth + 1);
}

/** `turn3search4`-style ids → the page they came from, across the whole chat. */
export function buildSourceIndex(mapping: unknown): SourceIndex {
  const index: SourceIndex = new Map();
  for (const node of Object.values(row(mapping) || {})) {
    walk(row(row(node)?.message)?.metadata, item => {
      const url = webUrl(item.url);
      if (!url) return;
      for (const ref of [item.ref_id, ...(Array.isArray(item.refs) ? item.refs : [])]) {
        const id = row(ref);
        if (typeof id?.turn_index !== 'number' || typeof id.ref_type !== 'string' || typeof id.ref_index !== 'number') continue;
        const key = `turn${id.turn_index}${id.ref_type}${id.ref_index}`;
        if (!index.has(key)) index.set(key, { url, ...(typeof item.title === 'string' ? { title: item.title } : {}) });
      }
    });
  }
  return index;
}

/**
 * The states ChatGPT's server already resolved for one component, in reply
 * order. Results are keyed by opaque ids; `constants` lists those ids in the
 * order the components appear.
 */
function resolvedStates(metadata: unknown, name: string): Row[] {
  const dil = row(row(metadata)?.model_dil_v2);
  const results = row(row(row(dil?.appData)?.opGenui)?.componentResults) || {};
  const order = new Map<unknown, number>(Object.entries(row(dil?.constants) || {}).map(([at, value]) => [value, Number(at)]));
  return Object.entries(results)
    .filter(([, value]) => row(value)?.componentName === name)
    .sort(([a], [b]) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map(([, value]) => row(row(value)?.state) || {});
}

export function youtubeId(url: string): string {
  return /(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(url)?.[1] || '';
}

const attr = (value: unknown) => `{${JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')}}`;

const WIDGETS: ReadonlySet<string> = new Set(OTHER_COMPONENT_TAGS);
const RESOLVED = new Set(['Cite', 'AsyncVideo', 'AsyncImage', 'AsyncImageGroup', 'Link', 'LinkCard', 'FileCite', 'Rating', 'ProductCard', ...WIDGETS]);

const imagesOf = (state: Row): Row[] => records(state.images, 12);
const picture = (image: Row | null | undefined) => {
  const src = webUrl(image?.thumbnail_url) || webUrl(image?.content_url);
  return src ? { src, href: webUrl(image?.url), title: image?.title } : null;
};

/** The few fields each data component draws, from its resolved state. */
function projected(name: string, state: Row): Row | null {
  if (WIDGETS.has(name)) { const data = plainState(state) as Row; return Object.keys(data).length ? data : null; }
  if (name === 'Link' || name === 'LinkCard') {
    const url = webUrl(state.url);
    return url ? { url, title: state.title, source: state.source_label, snippet: state.snippet } : null;
  }
  if (name === 'FileCite') {
    return typeof state.file_name === 'string' ? fileCitation(state.file_name, row(state.file_action_payload) || {}) : null;
  }
  if (name === 'Rating') {
    const attribution = row(state.attribution);
    return state.rating_label ? { rating: state.rating_label, reviews: state.review_count_label, provider: attribution?.provider_label, url: webUrl(attribution?.provider_url) } : null;
  }
  if (name === 'AsyncImageGroup') {
    const images = imagesOf(state).flatMap(image => picture(image) || []);
    return images.length ? { images } : null;
  }
  const product = row(state.product) || {};
  const title = state.title ?? product.title;
  return typeof title === 'string' ? {
    title, price: state.price ?? product.price, merchant: state.merchant ?? product.merchants, description: state.description,
    image: webUrl(state.image_url ?? product.image_url), url: webUrl(product.url),
  } : null;
}

function fileCitation(name: string, data: Row): Row {
  const pointer = row(data.input_pointer);
  const range = (label: string, from: unknown, to: unknown) =>
    typeof from === 'number' && from > 0 ? `${label}${from}${typeof to === 'number' && to > from ? `–${to}` : ''}` : '';
  const location = range('p. ', data.page_range_start, data.page_range_end) || range('L', pointer?.line_range_start, pointer?.line_range_end);
  const snippet = typeof data.snippet === 'string' ? data.snippet : typeof data.text === 'string' ? data.text : '';
  return { name, location, snippet: snippet.slice(0, 600) };
}

function enrichTags(parts: string[], metadata: unknown, index: SourceIndex): string[] {
  const found = parts.map(part => scanTags(part).tokens.filter(tag => !tag.closing && RESOLVED.has(tag.name)));
  const names = new Set(found.flat().map(tag => tag.name));
  const states = new Map([...names].map(name => [name, resolvedStates(metadata, name)]));
  const total = (name: string) => found.flat().filter(tag => tag.name === name).length;
  const seen = new Map<string, number>();
  // Position only identifies a state when every tag of that name has one.
  const nth = found.map(tags => tags.map(tag => {
    const at = seen.get(tag.name) || 0;
    seen.set(tag.name, at + 1);
    const list = states.get(tag.name)!;
    return list.length === total(tag.name) ? list[at] : undefined;
  }));

  return parts.map((part, number) => {
    let result = part;
    for (let at = found[number].length - 1; at >= 0; at--) {
      const tag = found[number][at];
      const state = nth[number][at];
      let extra = '';
      if (tag.name === 'Cite') {
        const refs = Array.isArray(tag.attrs.refs) ? tag.attrs.refs : [tag.attrs.ref];
        const items = (Array.isArray(state?.items) ? state.items : []).flatMap(item => {
          const url = webUrl(row(item)?.url);
          return url ? [{ url, title: row(item)?.title }] : [];
        });
        const sources = items.length ? items : refs.flatMap(ref => index.get(String(ref)) || []);
        if (sources.length) extra = ` sources=${attr(sources.slice(0, 6))}`;
      } else if (tag.name === 'AsyncVideo') {
        const video = row(state?.video);
        const source = index.get(String(tag.attrs.ref));
        const id = typeof video?.video_id === 'string' ? video.video_id : youtubeId(source?.url || '');
        if (id) extra = ` video_id=${attr(id)} title=${attr(video?.title ?? source?.title ?? '')}`;
      } else if (tag.name === 'AsyncImage') {
        // Images carry the query they answered, which beats position.
        const match = (states.get('AsyncImage') || []).flatMap(imagesOf).find(image => image.image_search_query === tag.attrs.query)
          || (state ? imagesOf(state)[0] : undefined);
        const image = picture(match);
        if (image) extra = ` image=${attr(image)}`;
      } else if (state) {
        const data = projected(tag.name, state);
        if (data) extra = ` resolved=${attr(data)}`;
      }
      if (!extra) continue;
      const end = tag.end - (tag.selfClosing ? 2 : 1);
      result = result.slice(0, end) + extra + result.slice(end);
    }
    return result;
  });
}

const mapTag = (data: Row) => `\n\n<MapWidgetV2 data=${attr({ title: data.title, points: (data.points as unknown[]).slice(0, 50) })} />\n\n`;
const blockTag = (name: string, data: unknown) => `\n\n<${name} data=${attr(data)} />\n\n`;

/** Map and graph widgets arrive as private-use markers that would otherwise be stripped. */
function placeWidgets(text: string, metadata: unknown): string {
  let result = text;
  const references = row(metadata)?.content_references;
  for (const raw of Array.isArray(references) ? references.slice(0, 64) : []) {
    const reference = row(raw);
    const data = row(reference?.data);
    const source = reference?.matched_text;
    if (reference?.category !== 'map' || !Array.isArray(data?.points) || !data.points.length) continue;
    if (typeof source === 'string' && source && result.includes(source)) result = result.split(source).join(mapTag(data));
  }
  return result.replace(/\uE200genui\uE202([\s\S]*?)\uE201/g, (match, payload: string) => {
    try {
      const widget = row(JSON.parse(payload));
      // ChatGPT's web page draws nothing for an e-mail preview, so no raw JSON is shown either.
      if (row(widget?.email_preview)) return '';
      const map = row(widget?.map_widget_v2);
      if (Array.isArray(map?.points) && map.points.length) return mapTag(map);
      const graph = row(widget?.graph);
      return graph && (Array.isArray(graph.expressions) || Array.isArray(graph.points)) ? blockTag('CortexGraph', graph) : match;
    } catch { return match; }
  });
}

const records = (value: unknown, limit: number): Row[] => (Array.isArray(value) ? value.slice(0, limit) : []).flatMap(item => {
  const record = row(item);
  return record ? [record] : [];
});

const markdownLink = (title: string, url: string) =>
  `[${title.replace(/[\[\]\\|]/g, '\\$&').replace(/\s+/g, ' ')}](<${url.replace(/[<>|\s]/g, encodeURIComponent)}>)`;

const videoTag = (id: string, title: unknown) => `\n\n<AsyncVideo video_id=${attr(id)} title=${attr(title ?? '')} />\n\n`;

/** The text that stands in for one marker, or null to leave it to be stripped. */
function referenceText(reference: Row): string | null {
  if (reference.type === 'video') {
    const url = webUrl(reference.url);
    const id = typeof reference.video_id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(reference.video_id) ? reference.video_id : youtubeId(url);
    if (id) return videoTag(id, reference.title);
    return url ? markdownLink(String(reference.title || url), url) : null;
  }
  if (reference.type === 'url') {
    const item = row(reference.item);
    const url = webUrl(item?.url);
    return url ? markdownLink(String(reference.title || item?.title || url), url) : null;
  }
  if (reference.type === 'image_group') {
    const images = records(reference.images, 12).flatMap(item => picture(row(item.image_result)) || []);
    return images.length ? `\n\n<AsyncImageGroup resolved=${attr({ images })} />\n\n` : null;
  }
  if (reference.type === 'file') return typeof reference.name === 'string' ? `<FileCite resolved=${attr(fileCitation(reference.name, reference))} />` : null;
  if (reference.type === 'entity') return typeof reference.name === 'string' ? `<Entity value=${attr(reference.name)} />` : null;
  if (reference.type === 'grouped_webpages') {
    const sources = records(reference.items, 6).flatMap(item => webUrl(item.url) ? [{ url: item.url, title: item.title }] : []);
    return sources.length ? `<Cite sources=${attr(sources)} />` : null;
  }
  return null;
}

/** Businesses a reply names carry coordinates; ChatGPT draws them as a map. */
function businessPoints(references: Row[]): Row[] {
  const points = new Map<string, Row>();
  for (const reference of references) {
    if (reference.type !== 'entity' && reference.type !== 'entity_metadata') continue;
    const data = row(reference.entity_data);
    const latitude = Number(data?.latitude ?? NaN);
    const longitude = Number(data?.longitude ?? NaN);
    if (typeof data?.name !== 'string' || !Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    points.set(data.name, { name: data.name, latitude, longitude, address: data.address });
  }
  return [...points.values()];
}

/** The "Sources" control and file list ChatGPT puts under a reply. */
function appendices(references: Row[]): string {
  const sources = references.filter(reference => reference.type === 'sources_footnote').flatMap(reference => records(reference.sources, 30))
    .flatMap(source => webUrl(source.url) ? [{ url: source.url, title: source.title, attribution: source.attribution }] : []);
  const files = references.filter(reference => reference.type === 'file_navlist').flatMap(reference => records(reference.items, 30))
    .flatMap(file => typeof file.name === 'string' ? [{ name: file.name, description: file.description }] : []);
  return (files.length ? blockTag('CortexFiles', files) : '') + (sources.length ? blockTag('CortexSources', sources) : '');
}

/**
 * Videos, links, place names and citations arrive as private-use markers
 * described by `content_references`; swap them in before markers are stripped.
 */
function placeReferences(parts: string[], metadata: unknown): string[] {
  const references = records(row(metadata)?.content_references, 256);
  const placed = parts.map(part => references.reduce((text, reference) => {
    const marker = reference.matched_text;
    if (typeof marker !== 'string' || !marker.startsWith('') || !text.includes(marker)) return text;
    const replacement = referenceText(reference);
    return replacement === null ? text : text.split(marker).join(replacement);
  }, part));
  const points = businessPoints(references);
  const last = placed.map(part => !!part.trim()).lastIndexOf(true);
  if (points.length && last >= 0 && !placed.some(part => part.includes('<MapWidgetV2 '))) placed[last] += mapTag({ points });
  if (last >= 0) placed[last] += appendices(references);
  return placed;
}

/** Run before private-use markers are stripped from the parts. */
export function enrichChatGptContent<T>(content: T, metadata: unknown, index: SourceIndex): T {
  const parts = row(content)?.parts;
  if (!Array.isArray(parts)) return content;
  const text = parts.map(part => typeof part === 'string' ? placeWidgets(part, metadata) : '');
  // Tags first: the ones written for markers below are already complete.
  const placed = placeReferences(enrichTags(text, metadata, index), metadata).map(hideTemplates);
  return { ...content, parts: parts.map((part, at) => typeof part === 'string' ? placed[at] : part) };
}
