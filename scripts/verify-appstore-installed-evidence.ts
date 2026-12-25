import assert from 'node:assert/strict';
import {
  LEGACY_EVIDENCE_PRODUCT_IDS,
  legacyInstalledProductIsBacked,
  reconcileInstalledProductsWithEvidence,
  type LegacyInstallEvidenceReaders,
} from '../lib/appstore/legacy-install-evidence';

const allMissing: LegacyInstallEvidenceReaders = {
  builder: () => false,
  dopamine: () => false,
  crucix: () => false,
  callAssistant: () => false,
};

const allPresent: LegacyInstallEvidenceReaders = {
  builder: () => true,
  dopamine: () => true,
  crucix: () => true,
  callAssistant: () => true,
};

const staleFlags = Object.fromEntries(LEGACY_EVIDENCE_PRODUCT_IDS.map((id) => [id, true]));
assert.deepEqual(
  reconcileInstalledProductsWithEvidence({ ...staleFlags, postiz: true }, allMissing),
  { postiz: true },
  'legacy flags without product-owned evidence must disappear from the public installed projection',
);
assert.deepEqual(
  reconcileInstalledProductsWithEvidence(staleFlags, allPresent),
  staleFlags,
  'every legacy product remains installed while its owned evidence exists',
);

for (const id of LEGACY_EVIDENCE_PRODUCT_IDS) {
  assert.equal(legacyInstalledProductIsBacked(id, false, allPresent), false, `${id} still requires its flag`);
  assert.equal(legacyInstalledProductIsBacked(id, true, allMissing), false, `${id} rejects a stale flag`);
  assert.equal(legacyInstalledProductIsBacked(id, true, allPresent), true, `${id} accepts flag plus evidence`);
}

assert.equal(
  legacyInstalledProductIsBacked('postiz', true, allMissing),
  true,
  'unrelated legacy products retain their existing owner contract',
);

console.log('PASS App Store installed projection requires owned evidence for Builder, Dopamine, Crucix and Call Assistant');

// Registry packages (GitNexus and every other non-bundled card) are installed
// only when their signed receipt says so. A stale installedProducts flag from a
// legacy installer or a failed update used to show "Installed" with Manage
// instead of Open and "Size: —".
{
  const storeSource = (await import('node:fs')).readFileSync(
    new URL('../components/appstore/AppStorePanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    storeSource,
    /MESSENGER_PRODUCT_IDS\.has\(product\.id\) \|\| !BUNDLED_PRODUCT_IDS\.has\(product\.id\)\n[\s\S]*?\? updates\[product\.id\]\?\.installed \?\? installedProducts\[product\.id\] === true/,
    'registry packages must let the signed receipt override a stale installedProducts flag',
  );
  console.log('PASS registry packages trust their install receipt over a stale settings flag');
}

// The readers above are loaded with require(). Under Turbopack a module that
// reaches `ws` or `tar` is async, so require() hands back a Promise, the reader
// throws, and a freshly installed app flips back to "not installed".
{
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.resolve(import.meta.dirname, '..');
  const source = fs.readFileSync(path.join(root, 'lib/appstore/legacy-install-evidence.ts'), 'utf8');
  const queue = [...source.matchAll(/require\('(\.\.?\/[^']+)'\)/g)]
    .map((match) => path.resolve(root, 'lib/appstore', match[1]));
  assert.equal(queue.length, 4, 'every legacy reader is covered');
  const seen = new Set<string>();
  while (queue.length) {
    const base = queue.pop()!;
    const file = [base, `${base}.ts`, path.join(base, 'index.ts')].find((item) => fs.existsSync(item) && fs.statSync(item).isFile());
    if (!file || seen.has(file)) continue;
    seen.add(file);
    if (!file.endsWith('.ts')) continue;
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\bfrom\s+)?'([^']+)'/gm)) {
      const spec = match[1];
      assert.ok(spec !== 'ws' && spec !== 'tar', `${path.relative(root, file)} makes an install-evidence reader async via ${spec}`);
      if (spec.startsWith('.')) queue.push(path.resolve(path.dirname(file), spec));
      else if (spec.startsWith('@/')) queue.push(path.join(root, spec.slice(2)));
    }
  }
  console.log('PASS legacy evidence readers stay synchronous');
}

// Size line: every legacy product sums its own install folders, bound to the
// folder mtime and the day, so the Store card never shows "—" for it.
{
  const fs = await import('node:fs');
  const os = await import('node:os');
  const pathMod = await import('node:path');
  const { isLegacySizeProduct, legacyInstallSizeSnapshot } = await import('../lib/appstore/legacy-install-size');
  for (const id of LEGACY_EVIDENCE_PRODUCT_IDS) assert.ok(isLegacySizeProduct(id), `${id} reports a size`);
  for (const id of ['postiz', 'openbot', 'capforge', 'comp-crm', 'chrome-devtools-mcp', 'skool-social', 'openmontage', 'callbot']) {
    assert.ok(isLegacySizeProduct(id), `${id} reports a size`);
  }
  assert.equal(isLegacySizeProduct('caveman'), false, 'receipt apps never use the legacy path');
  assert.equal(await legacyInstallSizeSnapshot('caveman'), null);

  const tmp = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'legacy-size-'));
  const cacheFile = pathMod.join(tmp, 'cache.json');
  try {
    const snapshot = await legacyInstallSizeSnapshot('openbot', { mode: 'blocking', cacheFile });
    assert.ok(snapshot && snapshot.refreshing === false && typeof snapshot.sizeBytes === 'number' && snapshot.sizeBytes >= 0,
      'an absent or present legacy install always yields a byte count');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
