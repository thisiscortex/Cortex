import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dialableNumber, resolveContactNumber } from './contacts';
import { contactCallIntentFromUserMessage, directCallIntentFromUserMessage } from './authority';
import { localConciergeFeatureFlags } from './feature-flags';

const book = async () => [
  { name: 'Minh', phones: [{ label: '_$!<Home>!$_', value: '0281 234 5678' }, { label: '_$!<Mobile>!$_', value: '090 123 4567' }] },
  { name: 'Minh Anh', phones: [{ label: 'mobile', value: '+41 79 123 45 67' }] },
  { name: 'Lan Nguyễn', phones: [{ label: 'work', value: '+84 91 111 2222' }, { label: 'home', value: '+84 91 333 4444' }] },
  { name: 'Shop', phones: [{ label: 'main', value: '1900 1234' }] },
];

test('an exact name wins over a longer one, and the mobile number is used', async () => {
  assert.deepEqual(await resolveContactNumber('anh Minh', book), {
    status: 'one', contact: { name: 'Minh', phone: '+84901234567' },
  });
});

test('several numbers are reported, an unknown or undialable name is none', async () => {
  assert.equal((await resolveContactNumber('lan nguyen', book)).status, 'many');
  assert.equal((await resolveContactNumber('Hùng', book)).status, 'none');
  assert.equal((await resolveContactNumber('Shop', book)).status, 'none');
  assert.equal(dialableNumber('0041 79 123 45 67'), '+41791234567');
});

test('a call by name needs Call Assistant, a call verb and no number', () => {
  assert.equal(contactCallIntentFromUserMessage('Call Assistant gọi cho anh Minh để hỏi giá phòng')?.contactQuery, 'anh Minh');
  assert.equal(contactCallIntentFromUserMessage('use Call Assistant to call Lan Nguyen, ask about Friday')?.contactQuery, 'Lan Nguyen');
  assert.equal(contactCallIntentFromUserMessage('gọi anh Minh giúp em'), null);
  assert.equal(contactCallIntentFromUserMessage('đừng dùng Call Assistant gọi anh Minh'), null);
  assert.equal(contactCallIntentFromUserMessage('làm sao để Call Assistant gọi anh Minh'), null);
  const numbered = 'Call Assistant gọi +84901234567';
  assert.notEqual(directCallIntentFromUserMessage(numbered), null);
  assert.equal(contactCallIntentFromUserMessage(numbered), null);
});

test('a macOS release opens the BlackHole route and the speech proof, Windows does not', () => {
  const env = {
    NODE_ENV: 'production',
    CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
    CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
    CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
    CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION: '1',
  } as NodeJS.ProcessEnv;
  const mac = localConciergeFeatureFlags(env, 'darwin');
  assert.equal(mac.developmentCallAudio && mac.speechImpliedConnection, true);
  assert.equal(localConciergeFeatureFlags(env, 'win32').developmentCallAudio, false);
});
