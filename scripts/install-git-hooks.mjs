#!/usr/bin/env node
// Points git at the tracked .githooks/ directory (identity check for commit/push).
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

if (!existsSync('.git') || !existsSync('.githooks')) process.exit(0)
const r = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' })
process.exit(r.status === 0 ? 0 : 0) // never fail an install over hooks
