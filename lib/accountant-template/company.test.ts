// @ts-expect-error Bun supplies test types in the test runner.
import { test, mock } from 'bun:test';
import {execFileSync} from 'node:child_process';
import { simple } from './example.fixture';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

test('upload, preview, approval and worker load stay isolated across companies', async () => {
  // paths.ts caches its roots on first import, including in other suites.
  if (process.env.WA_COMPANY_TEST_CHILD !== '1') {
    execFileSync(process.execPath,['test','./lib/accountant-template/company.test.ts'],{env:{...process.env,WA_COMPANY_TEST_CHILD:'1'}});
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'accountant-learn-'));
  const previous = process.env.CORTEX_DATA_DIR;
  const priorProject = process.env.CORTEX_PROJECT_DIR;
  process.env.CORTEX_PROJECT_DIR = root;
  process.env.CORTEX_DATA_DIR = root;
  try {
    mock.module('./author', () => ({ author: async () => simple }));
    const { POST } = await import('../../app/api/accountant/template/route');
    const { upsertAccountantCompany } = await import('../accountant-config');
    const { accountantScope } = await import('../accountant-scope');
    const { load, location } = await import('./store');
    const { createAccountantConfigLoader } = await import('../../bot/accountant/config');
    const { templateContext } = await import('../../bot/accountant/template');
    const accountId = 'legacy-default';
    const scope = accountantScope(accountId);
    assert.ok(scope.runDir.startsWith(root + '/'));
    for (const [slug, groupId] of [
      ['demo', '111@g.us'],
      ['second', '222@g.us'],
    ]) {
      const call = async (action: string, options: Record<string, unknown>) => {
        const response = await POST(
          new Request('http://localhost/api/accountant/template', {
            method: 'POST',
            body: JSON.stringify({ accountId, slug, groupId, action, ...options }),
          }),
        );
        const result = await response.json();
        assert.equal(response.status, 200, result.error);
        return result;
      };
      const bytes = Buffer.from('Vendor,Amount\nDemo,42\n').toString('base64');
      const { url } = await call('upload', { name: 'Test.csv', bytes });
      const preview = await call('analyze', { url });
      assert.equal(preview.saved, false);
      assert.equal(preview.id, undefined);
      const dir = location(accountId, slug);
      assert.equal(load(dir).active, undefined);
      upsertAccountantCompany(
        {
          slug,
          groupId,
          companyName: slug,
          reportTemplateUrl: url,
          language: 'en',
          employeePhones: [],
          reminderCron: 'off',
          provider: 'codex',
        },
        undefined,
        accountId,
      );
      const draft = await call('analyze', { url });
      assert.equal(draft.saved, true);
      assert.equal(load(dir).active, undefined);
      const { active } = await call('activate', { url, version: draft.version, start: 101 });
      assert.equal(active, draft.version);
      assert.equal(load(dir).book.id, undefined);
      const company = createAccountantConfigLoader({ whatsappCwd: scope.runDir }).load().companyForGroup(groupId);
      assert.ok(templateContext(company).includes(active));
      assert.ok(!templateContext({ ...company, groupId: 'other@g.us' }).includes(active));
      assert.equal(load(dir).groupId, groupId);
      const rule = await call('vendor', { url, version: active, pattern: 0, vendor: slug });
      assert.deepEqual(rule.rules, [{ version: active, pattern: 0, vendor: slug }]);
      assert.equal(
        (await call('vendor', { url, version: active, pattern: 0, vendor: slug, remove: true })).rules.length,
        0,
      );
    }
  } finally {
    mock.restore();
    if (previous === undefined) delete process.env.CORTEX_DATA_DIR;
    else process.env.CORTEX_DATA_DIR = previous;
    if (priorProject === undefined) delete process.env.CORTEX_PROJECT_DIR;
    else process.env.CORTEX_PROJECT_DIR = priorProject;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
