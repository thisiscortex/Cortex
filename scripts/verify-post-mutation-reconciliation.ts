import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bestEffortRefreshSessionCatalogAfterMutation } from '@/lib/session-catalog/service';

let warnings = 0;
const failed = await bestEffortRefreshSessionCatalogAfterMutation('claude', {
  refresh: async () => { throw new Error('fixture refresh failure'); },
  logger: { warn: () => { warnings += 1; } },
});
assert.equal(failed, null);
assert.equal(warnings, 1);

for (const file of [
  'app/api/projects/[slug]/route.ts',
  'app/api/session/[slug]/[sessionId]/route.ts',
  'app/api/projects/[slug]/name/route.ts',
  'app/api/session/[slug]/[sessionId]/name/route.ts',
]) {
  const source = fs.readFileSync(path.resolve(file), 'utf8');
  assert(source.includes('bestEffortRefreshSessionCatalogAfterMutation'), `${file} must use best-effort reconciliation`);
  assert(source.includes('refreshed:'), `${file} must report reconciliation status`);
}

const sessionsApp = fs.readFileSync(path.resolve('components/SessionsApp.tsx'), 'utf8');
const projectDeleteStart = sessionsApp.indexOf('const handleProjectDirectoryDeleted');
const projectDeleteEnd = sessionsApp.indexOf('const handleProjectNameChanged', projectDeleteStart);
const projectDelete = projectDeleteStart >= 0 && projectDeleteEnd > projectDeleteStart
  ? sessionsApp.slice(projectDeleteStart, projectDeleteEnd)
  : '';
assert(projectDelete.includes('setProjectsRefreshNonce'), 'folder deletion must invalidate an in-flight stale catalog response');
assert(projectDelete.includes('removeCatalogProject'), 'folder deletion must remove the paged catalog project without treating loaded rows as full inventory');
assert(projectDelete.includes('else for (const sessionId of sessionIds) removeCatalogSession'), 'partial folder deletion must remove only exact successful session ids');
assert(projectDelete.includes('deletedKeys.has(activeKey)'), 'partial folder deletion must preserve a surviving active session');
assert(sessionsApp.includes('sessionNav?.sendUrl || sessionNav?.fetchUrl || chat.retryUrl'), 'selected read-only sessions must resolve from their fetch/retry URL');
console.log('post-mutation reconciliation: ok');
