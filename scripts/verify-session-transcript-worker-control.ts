import assert from 'node:assert/strict';
import { workerTranscriptLifecycleBlocksSend } from '../components/session-workspace/workerTranscriptControl';

assert.equal(workerTranscriptLifecycleBlocksSend('active', true), true);
assert.equal(workerTranscriptLifecycleBlocksSend('inactive', false), false);
assert.equal(workerTranscriptLifecycleBlocksSend('unavailable', false), true, 'unavailable must remain conservative even after an inactive prior value');
assert.equal(workerTranscriptLifecycleBlocksSend('unavailable', undefined), true);
console.log('Session transcript worker lifecycle control verification passed.');
