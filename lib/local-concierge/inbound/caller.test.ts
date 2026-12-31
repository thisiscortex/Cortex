import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contactNumbersByExactName } from '../contacts';
import { bannerCallerName, identifyInboundCaller, type BannerLine } from './caller';

const line = (text: string, x: number, y: number): BannerLine => ({ text, x, y, w: 0.2, h: 0.017 });
// Positions as Vision returned them for a real macOS 27 banner.
const banner = [line('Ask Gemini', 0.91, 0.008), line('Wintel 404', 0.67, 0.055), line('From Your iPhone', 0.699, 0.08)];
const access = () => ({ trustedNumbers: ['+84901234567'], publicWorkspaces: [] });
const book = async () => [
  { name: 'Wintel 404', phones: [{ label: 'mobile', value: '090 123 4567' }, { label: 'home', value: '+41 79 123 45 67' }] },
  { name: 'Minh', phones: [{ label: 'mobile', value: '0911 111 222' }] },
  { name: 'Minh', phones: [{ label: 'mobile', value: '0933 333 444' }] },
];
const numbersFor = (name: string) => contactNumbersByExactName(name, book);

test('the name above "From Your iPhone" is looked up and matched to the trusted list', async () => {
  assert.equal(bannerCallerName(banner), 'Wintel 404');
  assert.deepEqual(await identifyInboundCaller({ read: async () => banner, numbersFor, access }), {
    name: 'Wintel 404', numbers: ['+84901234567', '+41791234567'], trusted: true,
  });
});

test('a shared name, a guessed name and an unreadable banner are never trusted', async () => {
  const shown = (name: string) => async () => [line(name, 0.7, 0.055), line('From Your iPhone', 0.7, 0.08)];
  for (const name of ['Minh', 'Maybe: Wintel 404', 'Stranger']) {
    const caller = await identifyInboundCaller({ read: shown(name), numbersFor, access });
    assert.deepEqual([caller?.numbers, caller?.trusted], [[], false], name);
  }
  assert.equal(await identifyInboundCaller({ read: async () => [], numbersFor, access }), null);
});

test('an unsaved caller shown as a number needs no contact', async () => {
  const caller = await identifyInboundCaller({
    read: async () => [line('+84 90 123 4567', 0.7, 0.055), line('From Your iPhone', 0.7, 0.08)], numbersFor, access,
  });
  assert.equal(caller?.trusted, true);
});
