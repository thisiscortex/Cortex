import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/** Everything this MCP stores lives under one directory the host names. */
export function googleCloudPaths(root = process.env.CORTEX_GOOGLE_CLOUD_DIR) {
  if (!root || !path.isAbsolute(root)) throw new Error('CORTEX_GOOGLE_CLOUD_DIR must be an absolute path.');
  const credentials = path.join(root, 'credentials');
  return {
    root,
    credentials,
    client: path.join(credentials, 'client.json'),
    adc: path.join(credentials, 'adc.json'),
    meta: path.join(credentials, 'meta.json'),
    authorization: path.join(credentials, 'authorization.json'),
    gmailAccess: path.join(credentials, 'gmail-access.json'),
  };
}

export function ensureDirectory(directory, mode = 0o700) {
  fs.mkdirSync(directory, { recursive: true, mode });
  if (process.platform !== 'win32') fs.chmodSync(directory, mode);
}

export function atomicWriteJson(file, value, mode = 0o600) {
  ensureDirectory(path.dirname(file), 0o700);
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode, flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally {
    removeFile(temporary);
  }
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function removeFile(file) {
  try {
    fs.unlinkSync(file);
    return true;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    return false;
  }
}

/** Masks every Google credential shape before text reaches a log, an error, or a tool result. */
export function redact(text) {
  return String(text)
    .replace(/GOCSPX-[A-Za-z0-9_-]+/g, 'GOCSPX-[redacted]')
    .replace(/\b1\/\/[A-Za-z0-9_-]{20,}/g, '[redacted-refresh-token]')
    .replace(/\bya29\.[A-Za-z0-9._-]+/g, '[redacted-access-token]')
    // Named secret fields only: a generic "code"/"token" key would also mask
    // error codes such as {"code": "token_exchange_failed"}.
    .replace(/((?:client_secret|clientSecret|refresh_token|refreshToken|access_token|accessToken|id_token|api[_-]?key|password)["']?\s*[=:]\s*["']?)[^\s,;"'&]+/gi, '$1[redacted]')
    .replace(/([?&]code=)[^\s&"']+/g, '$1[redacted]')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/-]+/gi, '$1[redacted]');
}
