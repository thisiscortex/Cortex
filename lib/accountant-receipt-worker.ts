import fs from 'node:fs';
import { accountantScope } from './accountant-scope';
import { readAccountantCompanies } from './accountant-config';
import { syncAllRecordedReceiptsToGoogleDrive } from './accountant-google-drive';
import { listWhatsAppAccounts } from './messengers/whatsapp-accounts';
import { isAccountantEntitled } from './messengers/accountant-entitlement';

const state = globalThis as typeof globalThis & {
  accountantReceiptTimer?: NodeJS.Timeout;
  accountantReceiptScan?: Promise<void>;
};

export function startReceiptWorker() {
  if (state.accountantReceiptTimer) return;
  const tick = () => {
    state.accountantReceiptScan ??= scanAccounts()
      .catch(() => console.warn('[accountant] Receipt scan unavailable. Will retry.'))
      .finally(() => { state.accountantReceiptScan = undefined; });
  };
  state.accountantReceiptTimer = setInterval(tick, 5 * 60_000);
  state.accountantReceiptTimer.unref();
  setTimeout(tick, 5_000).unref();
}

async function scanAccounts() {
  const accounts = listWhatsAppAccounts().filter(({ id }) => fs.existsSync(accountantScope(id).configFile));
  if (!accounts.length || !await isAccountantEntitled()) return;
  for (const { id } of accounts) {
    try {
      const { companies } = readAccountantCompanies(accountantScope(id).configFile);
      await syncAllRecordedReceiptsToGoogleDrive(companies, id);
    } catch { console.warn('[accountant] Could not finish receipt scan. Will retry.'); }
  }
}
