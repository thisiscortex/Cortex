const test = require('node:test');
const assert = require('node:assert/strict');
const { withoutElectronUserAgent } = require('./internal-browser-user-agent');

const UA = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Cortex/1.0 Chrome/156.0 Electron/45.0.0 Safari/537.36';

test('drops only the Electron token for ordinary sites', () => {
  const headers = withoutElectronUserAgent('https://www.kmu.admin.ch/', { 'User-Agent': UA, Accept: '*/*' });
  assert.equal(headers['User-Agent'], UA.replace(' Electron/45.0.0', ''));
  assert.equal(headers.Accept, '*/*');
});

test('keeps the native identity for Google', () => {
  for (const url of ['https://accounts.google.com/', 'https://accounts.google.co.uk/', 'https://www.youtube.com/', 'https://apis.googleapis.com/x']) {
    assert.equal(withoutElectronUserAgent(url, { 'User-Agent': UA }), null, url);
  }
  assert.ok(withoutElectronUserAgent('https://google.com.example.org/', { 'User-Agent': UA }));
});

test('leaves requests without an Electron token alone', () => {
  assert.equal(withoutElectronUserAgent('https://example.com/', { 'User-Agent': 'Chrome/156.0' }), null);
  assert.equal(withoutElectronUserAgent('https://example.com/', {}), null);
  assert.equal(withoutElectronUserAgent('not a url', { 'User-Agent': UA }), null);
});
