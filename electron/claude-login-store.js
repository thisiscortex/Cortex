'use strict';

// Each app keeps its own Claude subscription login instead of the Claude Code
// login every other tool shares (terminal CLI, Claude Desktop, IDE plugins).
//
// A refresh token is single-use: a CLI that refreshes and then loses the reply
// (stopped, crashed, slept, network cut) leaves the stored token rotated away,
// and the next CLI clears the login. Any tool reading the shared Keychain item
// could do that to Cortex. CLAUDE_SECURESTORAGE_CONFIG_DIR moves only the
// credential (a separate `Claude Code-credentials-<hash>` Keychain item, or a
// .credentials.json there on other platforms) and its refresh lock; ~/.claude
// keeps sessions, projects and settings. Every Claude CLI the app starts
// inherits the variable through the server environment.
const fs = require('fs');
const path = require('path');

function claudeLoginStoreDirectory(dataDir) {
  return path.join(dataDir, 'claude-login');
}

/** Points `env` at the app's own Claude login store unless the user already chose one. */
function applyClaudeLoginStore(env, dataDir) {
  if (env.CLAUDE_SECURESTORAGE_CONFIG_DIR !== undefined) return env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  const dir = claudeLoginStoreDirectory(dataDir);
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { /* the CLI reports an unusable store */ }
  env.CLAUDE_SECURESTORAGE_CONFIG_DIR = dir;
  return dir;
}

module.exports = { applyClaudeLoginStore, claudeLoginStoreDirectory };
