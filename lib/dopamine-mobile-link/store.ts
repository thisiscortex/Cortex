import fs from 'node:fs';
import { DOPAMINE_MOBILE_LINK_FILE } from '../paths';
import { atomicWriteJson, readJsonFile } from '../appstore/fs';

export interface LastTest {
  at: string;
  ok: boolean;
  status: string;
}

export interface StoredPairing {
  schemaVersion: 1;
  apiKey: string;
  webhookUrl: string;
  nonce: string;
  accountLabel?: string;
  pairedAt: string;
  lastTest: LastTest | null;
}

export function readPairing(filePath: string = DOPAMINE_MOBILE_LINK_FILE): StoredPairing | null {
  const stored = readJsonFile<StoredPairing>(filePath, 16 * 1024);
  if (!stored || stored.schemaVersion !== 1 || !stored.apiKey || !stored.webhookUrl) return null;
  return stored;
}

// atomicWriteJson creates the directory 0700 and the file 0600.
export function writePairing(pairing: StoredPairing, filePath: string = DOPAMINE_MOBILE_LINK_FILE): void {
  atomicWriteJson(filePath, pairing, 0o600);
}

export function clearPairing(filePath: string = DOPAMINE_MOBILE_LINK_FILE): void {
  fs.rmSync(filePath, { force: true });
}
