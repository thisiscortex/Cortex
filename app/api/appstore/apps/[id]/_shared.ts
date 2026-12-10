/**
 * The App Store route guards, re-exported from their home in
 * `lib/appstore/route-guard.ts`.
 *
 * The bodies moved out when `/api/file-preview/*` needed them and could not
 * reach into a `[id]` route folder. This file stays so the sibling routes'
 * `from '../_shared'` imports — and the shape reviewers already know — are
 * unchanged.
 */
export { guard, json, type GuardFailure, type GuardSuccess } from '@/lib/appstore/route-guard';
