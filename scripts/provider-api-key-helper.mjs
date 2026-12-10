import fs from 'node:fs';

const file = process.argv[2];
if (!file) process.exit(2);

try {
  const entry = fs.lstatSync(file);
  if (!entry.isFile() || entry.isSymbolicLink() || entry.size > 16 * 1024) process.exit(2);
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  const key = typeof config?.apiKey === 'string' ? config.apiKey.trim() : '';
  if (config?.version !== 1 || config?.mode !== 'api_key' || !key || /[\r\n\0]/.test(key)) process.exit(2);
  process.stdout.write(key);
} catch {
  process.exit(2);
}
