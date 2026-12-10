import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '../..');
// Only repository source filenames; no user state enumeration.
const files = execFileSync('git', ['ls-files', '-z', 'app', 'components', 'lib', 'electron', 'scripts'],
  { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
for (const file of ['app/global-error.tsx', 'instrumentation.ts', 'instrumentation-client.ts',
  'scripts/verify-observability.ts', 'scripts/verify-observability-electron.mjs',
  // Keep new, intentionally owned feature files visible before their first
  // commit: `git ls-files` cannot enumerate an untracked implementation yet.
  'app/api/project-pins/route.ts', 'app/api/session-catalog/resolve/route.ts',
  'components/session-workspace/ProjectHeader.tsx',
  'components/session-workspace/ProjectSessionPager.tsx', 'lib/project-pins.ts',
  'scripts/verify-project-pins.ts',
  // ChatGPT server-side Lock chat (plans/web-chat-lock/).
  'app/api/codex/locked-chats/status/route.ts', 'app/api/codex/locked-chats/verify/route.ts',
  'app/api/codex/locked-chats/list/route.ts', 'app/api/codex/conversation/[id]/lock/route.ts',
  'lib/codex-locked-chats.ts', 'scripts/verify-chatgpt-locked-chats.ts',
  'scripts/verify-chatgpt-locked-chats-e2e.mjs',
  'components/web-conversations/locked/lockedChatsApi.ts',
  'components/web-conversations/locked/useLockedChats.ts',
  'components/web-conversations/locked/LockedChatsGroup.tsx',
  'components/web-conversations/locked/LockedChatsLayer.tsx',
  'components/web-conversations/locked/LockedChatsMenu.tsx',
  'components/web-conversations/locked/LockedChatsPinDialog.tsx']) {
  if (fs.existsSync(path.join(root, file))) files.push(file);
}
for (const directory of ['electron/observability', 'lib/observability', 'scripts/observability', 'components/observability', 'app/api/observability']) {
  const full = path.join(root, directory);
  if (fs.existsSync(full)) for (const name of fs.readdirSync(full, { recursive: true })) {
    if (fs.lstatSync(path.join(full, name)).isFile()) files.push(`${directory}/${name}`);
  }
}
const source = [...new Set(files.filter(file => /\.(?:tsx?|[cm]?js)$/.test(file)))].sort();
const channels = new Set();
for (const file of source.filter(file => file.startsWith('electron/') && !file.includes('.test.'))) {
  const code = fs.readFileSync(path.join(root, file), 'utf8');
  for (const match of code.matchAll(/ipcMain\.(?:handle|on)\(\s*['"]([^'"]+)['"]/g)) channels.add(match[1]);
  for (const match of code.matchAll(/['"]([a-z][a-z0-9-]*:[a-z0-9][a-z0-9:_-]*)['"]/g)) channels.add(match[1]);
}
const routes = [...new Set(files)].filter(file => /^app\/api\/.*\/route\.ts$/.test(file))
  .map(file => file.replace(/^app/, '').replace(/\/route\.ts$/, '')).sort((a, b) => b.length - a.length);
fs.mkdirSync(path.join(root, 'lib/observability'), { recursive: true });
for (const [name, values] of [['source-files', source], ['route-templates', routes], ['channels', [...channels].sort()]]) {
  fs.writeFileSync(path.join(root, 'lib/observability', `${name}.json`), `${JSON.stringify(values, null, 2)}\n`);
}
console.log(`Observability inventory: ${source.length} source files, ${routes.length} route templates`);
