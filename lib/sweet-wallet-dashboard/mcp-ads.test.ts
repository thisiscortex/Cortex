import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createSweetAdsMcpController, SWEET_ADS_MCP_ACKNOWLEDGEMENT } from './mcp-ads';
import type { SweetAdKind, SweetExplorerAd, SweetWalletAd } from './client';

const wallet = (id: string, description = id): SweetWalletAd => ({ id, description, logoUri: '', redirectUrl: '' });
const explorer = (id: string, name = id): SweetExplorerAd => ({ id, name, type: 'banner', description: `${name} description`, logoUri: '', redirectUrl: '' });

function fixture() {
  let walletAds = [wallet('wallet-1', 'First wallet ad')];
  let explorerAds = [explorer('explorer-1', 'First explorer ad')];
  let revision = 0;
  const controller = createSweetAdsMcpController({
    fetchAds: async () => ({ app: 'sweet_dopamine', walletAds, explorerAds }),
    updateAds: async (kind: SweetAdKind, input: unknown) => {
      const rows = input as Array<Record<string, string>>;
      revision += 1;
      if (kind === 'wallet') {
        walletAds = rows.map((row, index) => ({ id: `wallet-r${revision}-${index}`, description: row.description!, logoUri: row.logoUri!, redirectUrl: row.redirectUrl! }));
        return { app: 'sweet_dopamine', kind, ads: walletAds };
      }
      explorerAds = rows.map((row, index) => ({ id: `explorer-r${revision}-${index}`, name: row.name!, type: row.type!, description: row.description!, logoUri: row.logoUri!, redirectUrl: row.redirectUrl! }));
      return { app: 'sweet_dopamine', kind, ads: explorerAds };
    },
  });
  return { controller, state: () => ({ walletAds, explorerAds }) };
}

describe('Sweet ads MCP controller', () => {
  test('lists the active app and can filter one category', async () => {
    const { controller } = fixture();
    const all = await controller.list({});
    assert.equal(all.app, 'sweet_dopamine');
    assert.deepEqual(all.counts, { wallet: 1, explorer: 1 });
    const onlyWallet = await controller.list({ kind: 'wallet' });
    assert.ok(onlyWallet.walletAds);
    assert.equal(onlyWallet.walletAds.length, 1);
    assert.equal('explorerAds' in onlyWallet, false);
  });

  test('requires acknowledgement and appends a validated wallet ad', async () => {
    const { controller, state } = fixture();
    await assert.rejects(controller.add({ kind: 'wallet', ad: { description: 'Second' } }), /acknowledgement/);
    const result = await controller.add({
      kind: 'wallet',
      acknowledgement: SWEET_ADS_MCP_ACKNOWLEDGEMENT,
      ad: { description: 'Second', logoUri: 'https://example.com/logo.png', redirectUrl: 'https://example.com/' },
    });
    assert.equal(result.count, 2);
    assert.deepEqual(state().walletAds.map((ad) => ad.description), ['First wallet ad', 'Second']);
    assert.equal(state().explorerAds.length, 1);
  });

  test('edits by current id, preserves order, and rejects unsupported authority', async () => {
    const { controller, state } = fixture();
    const result = await controller.edit({
      kind: 'explorer',
      adId: 'explorer-1',
      acknowledgement: SWEET_ADS_MCP_ACKNOWLEDGEMENT,
      changes: { name: 'Updated explorer', redirectUrl: 'https://example.com/new' },
    });
    assert.equal(result.updated, true);
    assert.equal(state().explorerAds[0]?.name, 'Updated explorer');
    assert.equal(state().explorerAds[0]?.description, 'First explorer ad description');
    await assert.rejects(controller.edit({
      kind: 'wallet',
      adId: state().walletAds[0]?.id,
      acknowledgement: SWEET_ADS_MCP_ACKNOWLEDGEMENT,
      changes: { app: 'sweet' },
    }), /not supported/);
  });

  test('rejects missing ids, empty changes, insecure URLs, and excess caller fields', async () => {
    const { controller } = fixture();
    await assert.rejects(controller.edit({ kind: 'wallet', adId: 'missing', acknowledgement: SWEET_ADS_MCP_ACKNOWLEDGEMENT, changes: { description: 'x' } }), /No active-app ad/);
    await assert.rejects(controller.edit({ kind: 'wallet', adId: 'wallet-1', acknowledgement: SWEET_ADS_MCP_ACKNOWLEDGEMENT, changes: {} }), /At least one/);
    await assert.rejects(controller.add({ kind: 'wallet', acknowledgement: SWEET_ADS_MCP_ACKNOWLEDGEMENT, ad: { description: 'Bad', redirectUrl: 'http://example.com' } }), /HTTPS/);
    await assert.rejects(controller.list({ app: 'sweet' }), /not supported/);
  });
});
