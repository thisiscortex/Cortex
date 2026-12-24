import { describe, expect, test } from 'bun:test';
const { scaledViewport } = require('./internal-browser-viewport');

describe('scaledViewport', () => {
  test('a narrow panel scales a wide layout down and fills the height', () => {
    expect(scaledViewport(1440, { width: 720, height: 450 })).toEqual({ width: 1440, height: 900, scale: 0.5 });
  });
  test('a panel wider than the layout is never scaled up', () => {
    expect(scaledViewport(800, { width: 1200, height: 600 })).toEqual({ width: 800, height: 600, scale: 1 });
  });
});
