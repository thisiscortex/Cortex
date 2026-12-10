// @ts-expect-error Bun supplies this module only to the fixture runner.
import { describe, expect, test } from 'bun:test';
import { buildSourceIndex, enrichChatGptContent } from './enrich';

const mapping = { a: { message: { metadata: { search_result_groups: [{ entries: [
  { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Clip', ref_id: { turn_index: 1, ref_type: 'youtube', ref_index: 25 } },
] }] } } } };
const run = (text: string, metadata: unknown = {}) => enrichChatGptContent({ parts: [text] }, metadata, buildSourceIndex(mapping)).parts[0];

describe('ChatGPT component data', () => {
  test('refs resolve from search results anywhere in the chat', () => {
    expect(run('<AsyncVideo ref="turn1youtube25"/>')).toContain('video_id={"dQw4w9WgXcQ"}');
    expect(run('<Cite refs={["turn1youtube25"]}/>')).toContain('sources={[{"url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"');
    expect(run('`<Cite refs={["turn1youtube25"]}/>`')).not.toContain('sources=');
  });
  const resolved = (components: [string, string, unknown][]) => ({ model_dil_v2: {
    constants: Object.fromEntries(components.map(([id], at) => [String(at + 10), id])),
    appData: { opGenui: { componentResults: Object.fromEntries([...components].reverse().map(([id, componentName, state]) => [id, { status: 'resolved', componentName, state }])) } },
  } });

  test('server-resolved states are keyed by id and follow constants order', () => {
    const metadata = resolved([['u1', 'AsyncVideo', { video: { video_id: 'abcdefghijk' } }], ['u2', 'AsyncVideo', { video: { video_id: 'lmnopqrstuv' } }]]);
    expect(run('<AsyncVideo ref="x"/>\n<AsyncVideo ref="y"/>', metadata)).toMatch(/ref="x" video_id=\{"abcdefghijk"\}[\s\S]*ref="y" video_id=\{"lmnopqrstuv"\}/);
    expect(run('<AsyncVideo ref="x"/>', metadata)).not.toContain('video_id');
  });
  test('images match the query they answered', () => {
    const image = (query: string) => ({ images: [{ image_search_query: query, thumbnail_url: `https://img.test/${query}`, url: 'javascript:x' }] });
    const metadata = resolved([['u1', 'AsyncImage', image('led')], ['u2', 'AsyncImage', image('ntc')]]);
    const text = run('<AsyncImage query="ntc" maxWidth="112px"/>', metadata);
    expect(text).toContain('image={{"src":"https://img.test/ntc","href":""}}');
  });
  test('map markers become tags before markers are stripped', () => {
    const points = [{ name: 'A', latitude: 1, longitude: 2 }];
    const marker = '\uE200genui\uE202' + JSON.stringify({ map_widget_v2: { points } }) + '\uE201';
    expect(run(marker)).toContain('<MapWidgetV2 data=');
    const reference = { category: 'map', matched_text: 'MAP', data: { widget_type: 'map_widget_v2', points } };
    expect(run('see MAP', { content_references: [reference] })).toContain('<MapWidgetV2 data=');
  });
  test('an e-mail preview marker is dropped, not printed as JSON', () => {
    const marker = '\uE200genui\uE202' + JSON.stringify({ email_preview: { subject: 'Hi', sender: 'A' } }) + '\uE201';
    const out = run(`before ${marker} after`);
    expect(out).not.toContain('email_preview');
    expect(out).toContain('before');
  });
  test('video, link, place and citation markers become content instead of being stripped', () => {
    const marker = (...fields: string[]) => '' + fields.join('') + '';
    const video = marker('video', 'Clip', 'turn1youtube1');
    const link = marker('url', 'Maps (all)', 'https://maps.test/dir');
    const place = marker('entity', '["turn1business0","Noodle A"]');
    const card = marker('entity_metadata', '["turn1business0","two-lines","Noodle A"]');
    const cite = marker('cite', 'turn1search1');
    const entity_data = { name: 'Noodle A', latitude: '10.77', longitude: '106.69', address: '14 X' };
    const out = run(`## ${place}\n${card}\n${video}\n${link} ${cite}`, { content_references: [
      { type: 'video', matched_text: video, video_id: 'dQw4w9WgXcQ', title: 'Clip' },
      { type: 'url', matched_text: link, title: 'Maps (all)', item: { url: 'https://maps.test/dir?a=1' } },
      { type: 'entity', matched_text: place, name: 'Noodle A', entity_data },
      { type: 'entity_metadata', matched_text: card, entity_data },
      { type: 'grouped_webpages', matched_text: cite, items: [{ url: 'https://src.test/a', title: 'A' }] },
      { type: 'sources_footnote', matched_text: ' ' },
    ] });
    for (const fragment of ['## <Entity value={"Noodle A"} />', '<AsyncVideo video_id={"dQw4w9WgXcQ"}', '[Maps (all)](<https://maps.test/dir?a=1>)', '<Cite sources=', '<MapWidgetV2 data=', '"latitude":10.77']) expect(out).toContain(fragment);
    // The card marker is left for the route to strip, so nothing repeats the name.
    expect(out.replace(/\uE200[\s\S]*?\uE201/g, '').match(/Noodle A/g)).toHaveLength(2);
  });
  test('file citations, graphs, sources and file lists replace their markers', () => {
    const cite = '\uE200filecite\uE202turn0file0\uE202L5-L16\uE201';
    const graph = '\uE200genui\uE202{"graph":{"expressions":[{"latex":"y=x"}]}}\uE201';
    const text = run(`Rule ${cite}\n\n${graph}`, { content_references: [
      { type: 'file', matched_text: cite, name: 'a.docx', page_range_start: 1, page_range_end: 3, snippet: '<b>' },
      { type: 'sources_footnote', matched_text: ' ', sources: [{ url: 'https://example.com', title: 'Ex' }, { url: 'javascript:x' }] },
      { type: 'file_navlist', matched_text: '', items: [{ name: 'b.pdf' }] },
    ] });
    expect(text).toContain('<FileCite resolved={{"name":"a.docx","location":"p. 1–3","snippet":"\\u003cb\\u003e"}} />');
    expect(text).toContain('<CortexGraph data={{"expressions":[{"latex":"y=x"}]}} />');
    expect(text).toContain('<CortexSources data={[{"url":"https://example.com","title":"Ex"}]} />');
    expect(text).toContain('<CortexFiles data={[{"name":"b.pdf"}]} />');
    expect(text).not.toContain('javascript');
  });
  test('data components take their fields from the resolved state', () => {
    const metadata = resolved([['u1', 'LinkCard', { url: 'https://example.com', title: 'T', source_label: 'Ex' }], ['u2', 'Rating', { rating_label: '4.8', review_count_label: '(2K)' }]]);
    const text = run('<LinkCard ref="a"/>\n<Rating ref="b"/>', metadata);
    expect(text).toContain('resolved={{"url":"https://example.com","title":"T","source":"Ex"}}');
    expect(text).toContain('resolved={{"rating":"4.8","reviews":"(2K)","url":""}}');
  });
  test('image groups become a picture strip', () => {
    const marker = '\uE200image_group\uE202{"query":["x"]}\uE201';
    const text = run(`A ${marker} B`, { content_references: [{ type: 'image_group', matched_text: marker, images: [
      { image_result: { thumbnail_url: 'https://img.test/a', url: 'https://page.test/a', title: 'A' } }, { image_result: { thumbnail_url: 'javascript:x' } },
    ] }] });
    expect(text).toContain('<AsyncImageGroup resolved={{"images":[{"src":"https://img.test/a","href":"https://page.test/a","title":"A"}]}} />');
  });
});
