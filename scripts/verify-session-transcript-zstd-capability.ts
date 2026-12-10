import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { sessionTranscriptZstdCapability } from '../lib/session-transcripts/zstd-capability';

const capability = sessionTranscriptZstdCapability();
const expected = typeof (zlib as typeof zlib & { createZstdDecompress?: unknown }).createZstdDecompress === 'function';
assert.equal(capability.available, expected);
assert.equal(capability.available, capability.reason === null);
console.log(`Session transcript zstd capability verified for Node ${process.versions.node}: ${capability.available ? 'available' : 'unavailable'}.`);
