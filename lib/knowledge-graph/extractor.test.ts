// @ts-expect-error Bun supplies this module only to the fixture runner.
import { expect, test } from 'bun:test';
import { extractHeuristic } from './extractor';
import type { IndexedDoc } from './types';

function doc(overrides: Partial<IndexedDoc> = {}): IndexedDoc {
  return {
    id: 'file:/tmp/sample.ts',
    kind: 'source_code',
    title: 'sample.ts',
    snippet: 'Sample module.',
    ...overrides,
  };
}

test('technology dictionary matches are counted per occurrence', () => {
  const entities = extractHeuristic(
    doc({ snippet: 'A TypeScript and React app on Node.js. TypeScript everywhere.' }),
  );
  const byName = new Map(entities.map((entity) => [entity.name, entity.count]));
  expect(byName.get('TypeScript')).toBe(2);
  expect(byName.get('React')).toBe(1);
  expect(byName.get('Node.js')).toBe(1);
});

test('extraction is deterministic across repeated calls (shared matchers hold no per-call state)', () => {
  const input = doc({ snippet: 'Python and Rust services talking over WebSocket and REST API endpoints.' });
  const first = JSON.stringify(extractHeuristic(input));
  for (let i = 0; i < 5; i += 1) {
    expect(JSON.stringify(extractHeuristic(input))).toBe(first);
  }
  expect(first).toContain('Python');
});

test('project and file entities are emitted alongside technologies', () => {
  const entities = extractHeuristic(
    doc({ project: 'my-app', snippet: 'Uses Docker and the docker-compose.yml setup.' }),
  );
  const names = entities.map((entity) => entity.name);
  expect(names).toContain('my-app');
  expect(names).toContain('Docker');
});
