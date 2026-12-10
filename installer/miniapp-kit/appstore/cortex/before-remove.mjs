// Managed by Cortex Builder: quits the app before its files are removed or
// replaced. The data it saved on this Mac is kept.

import { loadApp, stopOwned } from '../lib/native.mjs';

await stopOwned(loadApp());
