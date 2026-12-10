// @ts-expect-error bun:test has no types in this project
import { describe, expect, test } from 'bun:test';
import { OTHER_COMPONENT_TAGS } from './componentNames';
import { describeWidget, hasContent, labelFor, plainState } from './widgets';

describe('widget model', () => {
  test('a state becomes title, facts, chips and rows', () => {
    const model = describeWidget('WeatherWidgetV3WithSource', {
      location: 'Alpine Town', title: 'Alpine Town', temperature: 18, condition: 'Cloudy', unit: 'C', id: 'x1',
      forecast: [{ day: 'Mon', high: 20, low: 12 }, { day: 'Tue', high: 21, low: 13 }],
    });
    expect(model.label).toBe('Weather');
    expect(model.title).toBe('Alpine Town');
    expect(model.facts.map(([key]) => key)).toContain('Temperature');
    expect(model.facts.map(([key]) => key)).not.toContain('Id');
    expect(model.table?.head).toEqual(['Day', 'High', 'Low']);
  });
  test('short strings become chips, objects with links become rows', () => {
    const model = describeWidget('FollowUpPillGroup', { suggestions: ['A', 'B'], items: [{ title: 'T', url: 'https://x.dev', image_url: 'https://x.dev/a.png' }] });
    expect(model.chips).toEqual(['A', 'B']);
    expect(model.rows[0]).toMatchObject({ title: 'T', url: 'https://x.dev' });
  });
  test('an empty state has no content', () => expect(hasContent(describeWidget('Standings', {}))).toBe(false));
  test('every component name gets a readable label', () => {
    for (const name of OTHER_COMPONENT_TAGS) expect(labelFor(name).length).toBeGreaterThan(1);
  });
  test('plainState is bounded and drops prototype keys', () => {
    const copy = plainState(JSON.parse('{"__proto__":{"a":1},"ok":"x","deep":{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"i":{"j":{"k":{"l":1}}}}}}}}}}}}}')) as Record<string, unknown>;
    expect(Object.keys(copy)).toEqual(['ok', 'deep']);
    expect(JSON.stringify(copy)).not.toContain('"l"');
  });
  test('tabs and groups that hold their own lists become sections', () => {
    const model = describeWidget('F1StandingsWidgetWithSource', {
      display_title: 'F1 2026',
      tabs: [{ label: 'Drivers', rows: [{ pos: 1, name: 'Verstappen', points: 100 }, { pos: 2, name: 'Norris', points: 90 }] }, { label: 'Teams', rows: [{ pos: 1, name: 'McLaren', points: 200 }, { pos: 2, name: 'Red Bull', points: 180 }] }],
    });
    expect(model.sections?.map(section => section.label)).toEqual(['Drivers', 'Teams']);
    expect(model.sections?.[0].table?.head).toEqual(['Pos', 'Name', 'Points']);
  });
  test('props that are only ids or a locale are not shown', () => {
    const model = describeWidget('NbaScores', { game_ids: ['073f3ff7-a72e', '8ffa8969-33ab'], locale_override: 'vi-VN' });
    expect(hasContent(model)).toBe(false);
  });
  test('a list of quotes is shown once, as rows', () => {
    const model = describeWidget('Reddit', { quotes: [{ ref: 'turn1reddit1', quote: 'Bring a warm coat.' }, { ref: 'turn1reddit1', quote: 'Very fresh morning.' }] });
    const shown = JSON.stringify(model);
    expect(shown.split('Bring a warm coat.').length - 1).toBe(1);
    expect(shown.split('Very fresh morning.').length - 1).toBe(1);
  });
});
