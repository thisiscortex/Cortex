import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Retains Builder's credential filters (lib/builder/core.ts redact), then
// removes other credential-shaped log material. Configs/transcripts/cookies
// are excluded by the collector's fixed file allowlist, never opened.
export function redactIntelDiagnostic(text) {
  return String(text)
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z ]+ )?PRIVATE KEY-----/g, '[REDACTED private key]')
    .replace(/(Authorization:\s*(?:Bearer|token)\s+)[^\s"']+/gi, '$1[REDACTED]')
    .replace(/\b(?:gh[oprsu]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED]')
    .replace(/\b(?:sk|sess)-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/^.*(?:cookie|authorization|password|passwd|api[_-]?key|(?:\b|[_-])token(?:\b|[_-])|(?:\b|[_-])secret(?:\b|[_-])|license[_-]?key|private[_-]?key|credential).*$/gim, '[REDACTED credential line]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/g, '$1[REDACTED]@')
    .replace(/([?&](?:token|key|secret|code|signature)=)[^\s&#]+/gi, '$1[REDACTED]')
    .split(os.homedir()).join('[HOME]');
}
export function readDiagnosticLog(file) {
  if (!fs.existsSync(file)) return 'Log not present.\n';
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Diagnostic log must be a regular file');
  const fd = fs.openSync(file, 'r');
  const bytes = Buffer.alloc(Math.min(stat.size, 512 * 1024));
  try { fs.readSync(fd, bytes, 0, bytes.length, Math.max(0, stat.size - bytes.length)); }
  finally { fs.closeSync(fd); }
  // Discard a partial leading line in truncated output.
  const text = stat.size > bytes.length ? bytes.toString('utf8').replace(/^[^\n]*\n/, '') : bytes.toString('utf8');
  return redactIntelDiagnostic(text);
}
async function main() {
  const args = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--product', '--port', '--checklist', '--output'].includes(args[i]) || !args[i + 1]) throw new Error('Usage: collect-intel-diagnostics.sh --product cortex|w3i [--port 3210] [--checklist results.txt] [--output file.tar.gz]');
    options[args[i]] = args[i + 1];
  }
  const product = options['--product'] || 'cortex';
  if (!['cortex', 'w3i'].includes(product)) throw new Error('Expected cortex or w3i');
  const port = Number(options['--port'] || 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  const name = product === 'cortex' ? 'Cortex' : 'W3I';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-intel-diagnostics-'));
  fs.chmodSync(root, 0o700);
  function command(binary, args) {
    try { return execFileSync(binary, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
    catch { return 'unavailable'; }
  }
  const write = (file, text) => fs.writeFileSync(path.join(root, file), redactIntelDiagnostic(text), { mode: 0o600 });
  try {
    const hardware = { product, collectedAt: new Date().toISOString(), os: command('/usr/bin/sw_vers', []), model: command('/usr/sbin/sysctl', ['-n', 'hw.model']), memory: command('/usr/sbin/sysctl', ['-n', 'hw.memsize']), cpu: command('/usr/sbin/sysctl', ['-n', 'machdep.cpu.brand_string']), appArchitecture: command('/usr/bin/lipo', ['-archs', `/Applications/${name}.app/Contents/MacOS/${name}`]) };
    write('hardware.json', JSON.stringify(hardware, null, 2));
    const stateName = product === 'cortex' ? '.cortex-ai-sessions' : '.cortex-ai-sessions-w3i';
    for (const log of ['install.log', 'update.log']) write(log, readDiagnosticLog(path.join(os.homedir(), stateName, log)));
    write('app.log', readDiagnosticLog(path.join(os.homedir(), 'Library', 'Logs', name, 'main.log')));
    if (options['--checklist']) write('checklist.txt', readDiagnosticLog(path.resolve(options['--checklist'])));
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/about`, { signal: AbortSignal.timeout(3000) });
      const about = await response.json();
      // Keep only immutable public metadata, never an arbitrary API payload.
      const metadata = {};
      for (const key of ['name', 'version', 'appId', 'commit', 'builtAt']) if (typeof about[key] === 'string') metadata[key] = about[key];
      metadata.runtime = {};
      for (const key of ['node', 'electron', 'next', 'react', 'platform', 'arch']) if (typeof about.runtime?.[key] === 'string') metadata.runtime[key] = about.runtime[key];
      write('about.json', JSON.stringify(metadata, null, 2));
    } catch { write('about.json', JSON.stringify({ error: 'App endpoint unavailable; keep the app open and confirm --port.' })); }
    const output = path.resolve(options['--output'] || path.join(os.homedir(), 'Downloads', `${product}-intel-diagnostics-${Date.now()}.tar.gz`));
    fs.mkdirSync(path.dirname(output), { recursive: true });
    if (fs.existsSync(output)) throw new Error('Refusing to overwrite an existing diagnostic archive');
    execFileSync('/usr/bin/tar', ['-czf', output, '-C', root, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    fs.chmodSync(output, 0o600);
    console.log(`Diagnostic archive: ${output}`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
