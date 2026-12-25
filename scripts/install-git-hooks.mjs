#!/usr/bin/env node
// Points git at the tracked .githooks/ directory (identity check for commit/push).
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

if (!existsSync('.git') || !existsSync('.githooks')) process.exit(0)
// Cortex Builder gives the user's checkout a development app identity. It is
// their own repository, so Cortex's identity check does not apply there.
const appId = (file, read) => { try { return read(JSON.parse(readFileSync(file, 'utf8'))) } catch { return undefined } }
if (appId('package.json', (json) => json.build?.appId) === 'com.local.cortex.development'
  || appId('products/w3i/profile.json', (json) => json.appId) === 'com.local.w3i.development') process.exit(0)

const r = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' })
process.exit(r.status === 0 ? 0 : 0) // never fail an install over hooks
