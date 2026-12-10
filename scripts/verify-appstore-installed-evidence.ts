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
