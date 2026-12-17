// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';

import {
  createComputerUseSession,
  diffAxSnapshots,
  flattenAxTree,
  hashBytes,
  noteObservation,
  renderAxDiff,
} from './computer-use-session';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('computer-use session', () => {
  test('hands out unique ids unless one is given', () => {
    const first = createComputerUseSession();
    const second = createComputerUseSession();
    expect(first.id).not.toBe(second.id);
    expect(createComputerUseSession('s-1').id).toBe('s-1');
    expect(first.turn).toBe(0);
  });

  test('first turn always sends the full tree', () => {
    const state = createComputerUseSession('s');
    const plan = noteObservation(state, { axNodes: [{ id: 'a', role: 'button' }] });
    expect(plan.sendFullTree).toBe(true);
    expect(plan.diff).toBeNull();
    expect(plan.turn).toBe(0);
    expect(state.turn).toBe(1);
    expect(state.lastFullTreeTurn).toBe(0);
  });

  test('unchanged second turn sends an empty diff, not the tree', () => {
    const state = createComputerUseSession('s');
    noteObservation(state, { axNodes: [{ id: 'a', role: 'button' }] });
    const plan = noteObservation(state, { axNodes: [{ id: 'a', role: 'button' }] });
    expect(plan.sendFullTree).toBe(false);
    expect(plan.diff).toEqual({ added: [], removed: [], changed: [] });
  });

  test('added, removed and changed nodes are reported by id', () => {
    const state = createComputerUseSession('s');
    noteObservation(state, { axNodes: [{ id: 'a', role: 'button' }, { id: 'b', role: 'field' }] });
    const plan = noteObservation(state, {
      axNodes: [{ id: 'a', role: 'button', name: 'Go' }, { id: 'c', role: 'link' }],
    });
    expect(plan.diff).toEqual({ added: ['c'], removed: ['b'], changed: ['a'] });
  });

  test('children do not affect the parent fingerprint', () => {
    const withoutChildren = flattenAxTree([{ id: 'a', role: 'group' }]);
    const withChildren = flattenAxTree([{ id: 'a', role: 'group', children: [{ id: 'b' }] }]);
    expect(withoutChildren.get('a')).toBe(withChildren.get('a'));
    expect(diffAxSnapshots(withoutChildren, withChildren)).toEqual({ added: ['b'], removed: [], changed: [] });
  });

  test('missing observation forces a full tree refresh', () => {
    const state = createComputerUseSession('s');
    noteObservation(state, { axNodes: [{ id: 'a' }] });
    const plan = noteObservation(state, {});
    expect(plan.sendFullTree).toBe(true);
    expect(state.lastFullTreeTurn).toBe(1);
  });

  test('explicit refresh resends the full tree', () => {
    const state = createComputerUseSession('s');
    noteObservation(state, { axNodes: [{ id: 'a' }] });
    const plan = noteObservation(state, { axNodes: [{ id: 'a' }] }, { forceFullTree: true });
    expect(plan.sendFullTree).toBe(true);
    expect(plan.diff).toBeNull();
  });

  test('changed regions are reported by id, duplicates counted once', () => {
    const state = createComputerUseSession('s');
    const first = noteObservation(state, { regions: [{ id: 'r1', bytes: bytes('one') }] });
    expect(first.changedRegions).toEqual(['r1']);
    const same = noteObservation(state, { regions: [{ id: 'r1', bytes: bytes('one') }] });
    expect(same.changedRegions).toEqual([]);
    const changed = noteObservation(state, {
      regions: [
        { id: 'r1', bytes: bytes('two') },
        { id: 'r1', bytes: bytes('two') },
        { id: 'r2', bytes: bytes('x') },
      ],
    });
    expect(changed.changedRegions).toEqual(['r1', 'r2']);
  });

  test('region cache stays bounded', () => {
    const state = createComputerUseSession('s');
    const regions = Array.from({ length: 80 }, (_, i) => ({ id: `r${i}`, bytes: bytes(`b${i}`) }));
    noteObservation(state, { regions });
    expect(state.regions.size).toBeLessThanOrEqual(64);
    expect(state.regions.has('r79')).toBe(true);
  });

  test('hashing is stable and sensitive', () => {
    expect(hashBytes(bytes('a'))).toBe(hashBytes(bytes('a')));
    expect(hashBytes(bytes('a'))).not.toBe(hashBytes(bytes('b')));
    expect(hashBytes(bytes('a'))).toHaveLength(64);
  });

  test('diff renders one line per node plus regions', () => {
    expect(renderAxDiff({ added: ['b'], removed: ['a'], changed: ['c'] }, ['r2', 'r1'])).toBe(
      '+ b\n- a\n~ c\n= r1,r2',
    );
    expect(renderAxDiff({ added: [], removed: [], changed: [] })).toBe('');
    expect(renderAxDiff(null)).toBe('');
  });

  test('rendering stays bounded on huge redraws', () => {
    const added = Array.from({ length: 250 }, (_, i) => `n${i}`);
    const rendered = renderAxDiff({ added, removed: [], changed: [] });
    const lines = rendered.split('\n');
    expect(lines.length).toBe(201);
    expect(lines[200]).toBe('… +50 more');
  });
});
