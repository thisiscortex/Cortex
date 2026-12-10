import path from 'node:path';
import { ACCOUNTANT_SKILL_FILE } from './paths';
import {
  LEGACY_WHATSAPP_ACCOUNT_ID,
  getWhatsAppAccount,
  whatsappAccountPaths,
} from './messengers/whatsapp-accounts';

export interface AccountantScopePaths {
  accountId: string;
  accountLabel: string;
  accountRoot: string;
  runDir: string;
  companiesDir: string;
  configFile: string;
  googleSheetsFile: string;
  googleDriveFile: string;
  googleReportsFile: string;
  reminderFile: string;
  eventLogFile: string;
  skillFile: string;
}

/** Resolve an Accountant scope from a host-owned WhatsApp account id. */
export function accountantScope(accountId: unknown = LEGACY_WHATSAPP_ACCOUNT_ID): AccountantScopePaths {
  const id = typeof accountId === 'string' && accountId ? accountId : LEGACY_WHATSAPP_ACCOUNT_ID;
  const account = getWhatsAppAccount(id);
  const whatsapp = whatsappAccountPaths(account.id);
  const configDir = path.join(whatsapp.runDir, 'config');
  return {
    accountId: account.id,
    accountLabel: account.label,
    accountRoot: whatsapp.accountRoot,
    runDir: whatsapp.runDir,
    companiesDir: path.join(whatsapp.runDir, 'companies'),
    configFile: path.join(configDir, 'companies.csv'),
    googleSheetsFile: path.join(configDir, 'google-sheets.json'),
    googleDriveFile: path.join(configDir, 'google-drive.json'),
    googleReportsFile: path.join(configDir, 'google-reports.json'),
    reminderFile: path.join(whatsapp.accountRoot, '.bot-reminders.json'),
    eventLogFile: whatsapp.eventLogFile,
    // The editable canonical skill is shared intentionally. Every save is
    // copied into every configured company workspace across all accounts.
    skillFile: ACCOUNTANT_SKILL_FILE,
  };
}

export function accountantAccountId(value: unknown): string {
  return accountantScope(value).accountId;
}

export function accountantAccountIdFromRequest(request: Request, body?: Record<string, unknown>): string {
  const query = new URL(request.url).searchParams.get('accountId');
  return accountantAccountId(body?.accountId ?? query ?? LEGACY_WHATSAPP_ACCOUNT_ID);
}
