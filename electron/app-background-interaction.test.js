const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { clickBackgroundButton } = require('./app-background-interaction');

function fixture(overrides = {}, count = 1) {
  let clicks = 0;
  const button = {
    innerText: 'Get in touch', disabled: false, form: null,
    getClientRects: () => [{}], closest: () => null, getAttribute: () => null,
    click: () => { clicks += 1; }, ...overrides,
  };
  const page = { webContents: {
    getURL: () => 'https://example.org/listing',
    executeJavaScript: async script => vm.runInNewContext(script, {
      location: { href: 'https://example.org/listing' },
      document: { querySelectorAll: selector => { assert.equal(selector, 'button'); return Array(count).fill(button); } },
      getComputedStyle: () => ({ visibility: 'visible', display: 'block' }),
    }),
  } };
  return { page, clicks: () => clicks };
}
const body = { expectedUrl: 'https://example.org/listing', buttonText: 'Get in touch' };

test('clicks one exact visible non-form button including an omitted type', async () => {
  const state = fixture();
  assert.equal((await clickBackgroundButton(state.page, body)).clicked, true);
  assert.equal(state.clicks(), 1);
});

test('rejects stale, ambiguous, form, submit and disabled targets before dispatch', async () => {
  for (const [overrides, count] of [[{}, 0], [{}, 2], [{form: {}}, 1], [{disabled:true}, 1],
    [{getAttribute: name => name === 'type' ? 'submit' : null}, 1], [{getClientRects: () => []}, 1]]) {
    const state = fixture(overrides, count);
    await assert.rejects(clickBackgroundButton(state.page, body));
    assert.equal(state.clicks(), 0);
  }
  const state = fixture();
  await assert.rejects(clickBackgroundButton(state.page, { ...body, expectedUrl: 'https://elsewhere.test' }));
  assert.equal(state.clicks(), 0);
});
