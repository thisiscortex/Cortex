import assert from 'node:assert/strict';
import en from '../messages/en.json';
import fr from '../messages/fr.json';
import vi from '../messages/vi.json';
import {
  describeToolUse, describeToolUseText, firstCommand, formatToolDescription, isRecognizedToolDescription, providerToolDescription,
  type ToolDescriptionTranslate,
} from '../lib/tool-descriptions';
import { commandDescription } from '../lib/tool-command-meanings';

/**
 * Verifies the tool-call description rules: provider text wins, exact
 * templates and plain-language command meanings cover known tools, every
 * message exists in en/vi/fr, and anything else returns null so the caller
 * renders it as before (no guessing from tool names).
 *
 * Run: bun scripts/verify-tool-descriptions.ts
 */

const d = (name: string, input: unknown) => describeToolUseText({ name, input });
const cmd = (command: string) => d('Bash', { command });

// Every locale has the same keys and the same placeholders.
const locales = { en: en.toolDescriptions, vi: vi.toolDescriptions, fr: fr.toolDescriptions } as Record<string, Record<string, string>>;
const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',');
for (const [locale, messages] of Object.entries(locales)) {
  assert.deepEqual(Object.keys(messages).sort(), Object.keys(locales.en).sort(), `${locale} toolDescriptions keys differ from en`);
  for (const [key, value] of Object.entries(messages)) {
    assert.equal(placeholders(value), placeholders(locales.en[key]), `${locale}.${key} placeholders differ from en`);
    // A lone ASCII apostrophe is ICU quoting syntax; translations use ’.
    assert.ok(!value.includes("'"), `${locale}.${key} uses an ASCII apostrophe`);
  }
}
const frTranslate: ToolDescriptionTranslate = (key, values) => locales.fr[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
const inFrench = (name: string, input: unknown) => {
  const description = describeToolUse({ name, input });
  return description ? formatToolDescription(description, frTranslate) : null;
};
// Every key a template can produce must exist in the messages.
const produced = new Set<string>();
const collect = (value: unknown) => {
  if (Array.isArray(value)) value.forEach(collect);
  else if (value && typeof value === 'object' && 'key' in value) {
    const { key, values = {} } = value as { key: string; values?: Record<string, unknown> };
    produced.add(key);
    if (key in locales.en) assert.equal(Object.keys(values).sort().join(','), placeholders(locales.en[key]), `${key} values do not match its placeholders`);
    Object.values(values).forEach(collect);
  }
};

assert.equal(d('constructor', {}), null);
assert.equal(d('toString', {}), null);

// Provider description wins over a template and is shown as written.
assert.equal(d('Bash', { command: 'ls', description: 'List the repo root' }), 'List the repo root');
assert.equal(inFrench('Bash', { command: 'ls', description: 'List the repo root' }), 'List the repo root');
assert.equal(d('left_click', { action_summary: 'Opens the Filters menu' }), 'Opens the Filters menu');
assert.equal(d('call', { toolSummary: 'Viewing config' }), 'Viewing config');
assert.equal(providerToolDescription('Bash', { description: 'x'.repeat(161) }), '');
assert.equal(providerToolDescription('Bash', { description: 'bash' }), '');
assert.equal(providerToolDescription('TaskUpdate', { description: 'long task body' }), '');
assert.equal(d('TaskCreate', { description: 'Add validation task' }), 'Add validation task');
assert.equal(d('TaskUpdate', { description: 'task body', title: 'Mark task complete' }), 'Mark task complete');
assert.equal(d('js', { title: 'Inspect page', code: 'throw new Error()' }), 'Inspect page');
assert.equal(d('request_access', { justification: 'Read project configuration' }), 'Read project configuration');
assert.equal(d('Bash', { command: 'ls', description: '  List\n\tfiles\u0000  ' }), 'List files');
const longDescription = d('Bash', { description: 'x'.repeat(120), command: 'ls' });
assert.ok(longDescription && longDescription.length <= 90 && longDescription.endsWith('...'));
assert.equal(d('Bash', { description: 'x'.repeat(161), command: 'ls' }), 'List the files');

// Plain-language meanings of shell commands.
assert.equal(cmd('pwd'), 'Check the current folder');
assert.equal(cmd('cd /repo && git status --short'), 'Check which files changed');
assert.equal(cmd('git diff --stat HEAD'), 'Review the code changes');
assert.equal(cmd('git -C /repo log --oneline -3'), 'Look at the change history');
assert.equal(cmd('git commit -m "fix"'), 'Save a checkpoint (commit)');
assert.equal(cmd('git push origin main'), 'Upload the changes');
assert.equal(cmd('git checkout -- a.ts'), 'Undo changes');
assert.equal(cmd('git merge-tree --write-tree a b'), 'Run a Git command (merge-tree)');
assert.equal(cmd('bun run verify:visualize'), 'Run checks (verify:visualize)');
assert.equal(cmd('bun run dist:dir'), 'Build the app (dist:dir)');
assert.equal(cmd('npm run dev'), 'Start the app (dev)');
assert.equal(cmd('bun install'), 'Install the dependencies');
assert.equal(cmd('bunx tsc --noEmit -p .'), 'Check the code for type errors');
assert.equal(cmd('npx -y gitnexus impact x'), 'Run the gitnexus tool');
assert.equal(cmd('rg -n "foo bar" lib'), 'Search lib for “foo bar”');
assert.equal(cmd("grep -rn 'needle' -g '*.ts'"), 'Search the code for “needle”');
assert.equal(cmd('sed -n 1,20p /repo/lib/paths.ts'), 'Read lib/paths.ts');
assert.equal(cmd("sed -i '' 's/a/b/' /repo/lib/paths.ts"), 'Edit lib/paths.ts');
assert.equal(cmd('cat /repo/docs/README.md'), 'Read docs/README.md');
assert.equal(cmd("cat > /tmp/x/probe.ts <<'EOF'\nbody\nEOF"), 'Write x/probe.ts');
assert.equal(cmd('ls -la /repo/src'), 'List the files in repo/src');
assert.equal(cmd('python3 /repo/scripts/run.py --x'), 'Run the script scripts/run.py');
assert.equal(cmd("python3 - <<'EOF'\nprint(1)\nEOF"), 'Run a short script');
assert.equal(cmd('node -e "1"'), 'Run a short script');
assert.equal(cmd('curl -s https://example.com/docs/page'), 'Open the web page example.com/docs');
assert.equal(cmd('kill -TERM 62490'), 'Stop a running program');
assert.equal(cmd('ps -eo pid,command'), 'Check which programs are running');
assert.equal(cmd('sleep 5'), 'Wait 5 s');
assert.equal(cmd('mkdir -p /tmp/a/b'), 'Create the folder a/b');
assert.equal(cmd('rm -rf /tmp/a/b'), 'Delete a/b');
assert.equal(cmd('open -a Notes'), 'Open Notes');
assert.equal(cmd('codesign -dvvv /a/Cortex.app'), 'Check the app’s signature');
assert.equal(cmd('frobnicate --hard'), 'Run command: frobnicate --hard');
// File names: from the full command (never a clipped one), variables filled in, several files counted.
assert.equal(cmd(`sed -n 72,90p ${'/very/long/directory/name'.repeat(3)}/plans/gasless/02-architecture-and-api.md`), 'Read gasless/02-architecture-and-api.md');
assert.equal(cmd(`sed -i '' 's/${'a'.repeat(90)}/b/' /repo/lib/paths.ts`), 'Edit lib/paths.ts');
assert.equal(cmd('F=/repo/lib/paths.ts; wc -l $F'), 'Read lib/paths.ts');
assert.equal(cmd('S=/tmp/run && cat "${S}/out.log"'), 'Read run/out.log');
assert.equal(cmd('export D=/repo/docs; head -n 40 $D/README.md'), 'Read docs/README.md');
assert.equal(cmd('wc -l $F'), 'Read a file');
assert.equal(cmd('strings "$(command -v agy)"'), 'Read agy');
assert.equal(cmd('cat a/one.ts b/two.ts'), 'Read a/one.ts and b/two.ts');
assert.equal(cmd('cat a.ts b.ts c.ts d.ts'), 'Read a.ts and 3 other files');
assert.equal(inFrench('Bash', { command: 'cat a.ts b.ts c.ts' }), 'Lire a.ts et 2 autres fichiers');
assert.equal(cmd('head -n 50 /repo/src/app.ts'), 'Read src/app.ts');
assert.equal(cmd('python3 $S/run.py'), 'Run a short script');
assert.equal(cmd('S=/tmp/x; python3 $S/run.py'), 'Run the script x/run.py');
assert.equal(cmd('echo hi > $OUT'), 'Write a file');
assert.equal(cmd("sed -i '' 's/a/b/\nt' /repo/lib/paths.ts"), 'Edit lib/paths.ts');
assert.equal(cmd("sed -i '' \\\n  -e 's/a/b/' \\\n  /repo/lib/paths.ts"), 'Edit lib/paths.ts');
assert.equal(cmd('cat components/markdown/{A.tsx,B.tsx,C.tsx}'), 'Read markdown/A.tsx and 2 other files');
assert.equal(cmd('echo "a;b" && ls'), 'Print a message');
assert.equal(cmd('ls /a/b | head'), 'List the files in a/b');
assert.equal(cmd("perl -e 'alarm 120; exec @ARGV' node run.cjs"), 'Run a short script');
assert.equal(cmd("perl -pi -e 's/a/b/' /repo/lib/paths.ts"), 'Edit lib/paths.ts');
assert.equal(cmd('for f in a b; do echo $f; done'), 'Repeat a command for several items');
assert.equal(cmd('export FOO=1; bun run verify:x'), 'Run checks (verify:x)');
assert.equal(cmd('timeout 30 bun test'), 'Run checks (test)');
assert.equal(cmd('env -i HOME=/x /usr/bin/git status'), 'Check which files changed');
assert.equal(cmd('(cd /repo && git diff)'), 'Review the code changes');
assert.equal(cmd('until curl -s x; do sleep 1; done'), 'Wait until something is ready');
assert.equal(cmd('stat /a/b/c.png'), 'Check the details of b/c.png');
assert.equal(cmd('S=/tmp/x && ls $S'), 'List the files in tmp/x');
assert.equal(d('exec_command', { command: "/bin/zsh -lc 'cd /repo && rg -n foo lib'" }), 'Search lib for “foo”');
assert.equal(d('exec_command', { command: 'bash -lc "git log --oneline -3"' }), 'Look at the change history');
assert.equal(inFrench('Bash', { command: 'git status' }), 'Voir quels fichiers ont changé');
assert.equal(inFrench('Bash', { command: 'pwd' }), 'Vérifier le dossier actuel');
assert.equal(inFrench('Bash', { command: 'bun run verify:x' }), 'Lancer les vérifications (verify:x)');
assert.ok(!cmd('tool --token supersecretvalue')!.includes('supersecretvalue'));
assert.ok(!cmd('curl -H "Authorization: Bearer abcdefghijkl" x')!.includes('abcdefghijkl'));

// Unrecognised commands keep the card's generic fallback.
const recognized = (name: string, input: unknown) => isRecognizedToolDescription(describeToolUse({ name, input })!);
assert.equal(recognized('Bash', { command: 'frobnicate --hard' }), false);
assert.equal(recognized('exec', 'await tools.exec_command({cmd:"frobnicate"}); await tools.exec_command({cmd:"ls"});'), false);
assert.equal(recognized('Bash', { command: 'git status' }), true);
assert.equal(recognized('Bash', { command: 'frobnicate', description: 'Run the frobnicator' }), true);
assert.equal(recognized('Read', { file_path: '/a/b.ts' }), true);

// Exact templates.
assert.equal(d('Read', { file_path: '/Users/a/repo/lib/paths.ts' }), 'Read lib/paths.ts');
assert.equal(inFrench('Read', { file_path: '/Users/a/repo/lib/paths.ts' }), 'Lire lib/paths.ts');
assert.equal(d('Read', { file_path: '/a/b/c.ts', offset: 10, limit: 20 }), 'Read b/c.ts (lines 11–30)');
assert.equal(d('read_file', { target_file: 'src/x.ts' }), 'Read src/x.ts');
assert.equal(d('Edit', { file_path: '/a/b/c.ts', old_string: 'a', new_string: 'b' }), 'Edit b/c.ts');
assert.equal(d('Write', { file_path: '/a/b/c.ts', content: '' }), 'Write b/c.ts');
assert.equal(d('Grep', { pattern: 'foo', path: '/a/b/lib' }), 'Search b/lib for “foo”');
assert.equal(d('Glob', { pattern: '**/*.ts' }), 'Look for files matching **/*.ts');
assert.equal(d('WebSearch', { query: 'electron abort' }), 'Search the web for “electron abort”');
assert.equal(d('WebFetch', { url: 'https://example.com/docs/page?q=1' }), 'Open the web page example.com/docs');
assert.equal(d('mcp__Claude_Browser__navigate', { url: 'https://example.com/a/b' }), 'Open the web page example.com/a');
assert.equal(
  d('apply_patch', { changes: '*** Update File: /r/a/one.ts\n*** Add File: /r/two.ts\n*** Delete File: /r/three.ts' }),
  'Edit a/one.ts and r/two.ts (+1 more)',
);
assert.equal(d('apply_patch', '*** Add File: /repo/src/new.ts\n+hello'), 'Create src/new.ts');
assert.equal(d('apply_patch', '*** Delete File: /repo/src/old.ts'), 'Delete src/old.ts');
assert.equal(d('Skill', { skill: 'run' }), 'Use the run skill');
assert.equal(d('view_file', { AbsolutePath: 'C:\\repo\\src\\app.ts' }), 'Read src/app.ts');
assert.equal(d('NotebookEdit', { notebook_path: '/repo/notebooks/demo.ipynb' }), 'Edit notebooks/demo.ipynb');
assert.equal(d('run_command', { CommandLine: 'git diff' }), 'Review the code changes');
assert.equal(d('grep_search', { Query: 'needle', SearchPath: '/repo/src' }), 'Search repo/src for “needle”');
assert.equal(d('LS', { path: '/repo/src' }), 'List the files in repo/src');
assert.equal(d('fetch', { url: 'https://user:password@example.com/docs/more?token=secret#fragment' }), 'Open the web page example.com/docs');
assert.equal(d('view_image', { path: '/repo/images/result.png' }), 'Look at the image images/result.png');
assert.equal(d('ToolSearch', { query: 'codegraph' }), 'Look up tools for “codegraph”');
assert.equal(d('mcp_list', {}), 'List MCP servers');
assert.equal(d('mcp__cortex__mcp_add', { name: 'github' }), 'Add MCP server github');
assert.equal(inFrench('mcp_remove', { name: 'linear' }), 'Supprimer le serveur MCP linear');
assert.equal(d('mcp_confirm', { pendingId: 'mcp_pending_1' }), 'Confirm the pending MCP change');
assert.equal(d('mcp_cancel', { pendingId: 'mcp_pending_1' }), 'Cancel the pending MCP change');
assert.equal(d('Read', { file_path: `/repo/${'p'.repeat(45)}/file.ts` }), 'Read file.ts');

// Codex code mode: `exec` scripts call tools.<name>(...); the first recognised call wins.
assert.equal(d('exec', 'text(await tools.exec_command({cmd:"cd /repo && git status --short", yield_time_ms:1000}));'), 'Check which files changed');
assert.equal(d('exec', "await tools.exec_command({'cmd':'rg -n \\'foo\\' lib'})"), 'Search lib for “foo”');
assert.equal(
  d('exec', 'text(await tools.write_stdin({session_id:1,chars:""})); text(await tools.exec_command({cmd:"bun run verify:x"})); text(await tools.write_stdin({session_id:2,chars:""}));'),
  'Run checks (verify:x) (+2 more)',
);
assert.equal(inFrench('exec', 'await tools.exec_command({cmd:"git status"}); await tools.exec_command({cmd:"ls"});'), 'Voir quels fichiers ont changé (+1 de plus)');
assert.equal(d('exec', 'text(await tools.write_stdin({session_id:1,chars:""}))'), 'Wait for the command to finish');
assert.equal(d('exec', 'text(await tools.write_stdin({session_id:1,chars:"y\\n"}))'), 'Type into a running command');
assert.equal(d('exec', 'text(await tools.apply_patch("*** Begin Patch\\n*** Add File: /repo/plans/x/README.md\\n+# Title\\n*** End Patch"))'), 'Create x/README.md');
assert.equal(
  d('exec', 'const patch = "*** Begin Patch\\n*** Update File: /repo/lib/a.ts\\n@@\\n- x.map(tools.map(1))\\n*** Update File: /repo/lib/b.ts\\n*** End Patch"; text(await tools.apply_patch(patch));'),
  'Edit lib/a.ts and lib/b.ts',
);
assert.equal(d('exec', 'const r=await tools.web__run({search_query:[{q:"electron window open"}]})'), 'Search the web for “electron window open”');
assert.equal(d('exec', 'const r=await tools.image_gen__imagegen({prompt:"logo"})'), 'Create an image');
assert.equal(d('exec', 'const r=await tools.view_image({path:"/tmp/proof/shot.png"}); image(r.image_url);'), 'Look at the image proof/shot.png');
assert.equal(d('exec', 'text(await tools.mcp__gitnexus__impact({target:"x",direction:"upstream"}))'), 'Use the gitnexus tool “impact”');
assert.equal(d('exec', 'text(ALL_TOOLS.filter(x=>/codegraph/.test(x.name)))'), 'Look up the available tools');
assert.ok(!d('exec', 'await tools.exec_command({cmd:"tool --token supersecretvalue"})')!.includes('supersecretvalue'));
const longExec = d('exec', `await tools.exec_command({cmd:"frobnicate ${'x'.repeat(200)}"}); await tools.exec_command({cmd:"ls"});`);
assert.ok(longExec && longExec.endsWith('... (+1 more)') && longExec.length <= 90, String(longExec));

// Batches name their steps.
assert.equal(
  d('mcp__computer-use__computer_batch', { actions: [{ action: 'left_click' }, { action: 'type' }, { action: 'key' }, { action: 'screenshot' }] }),
  '4 steps: Click, Type text, Press keys (+1)',
);
assert.equal(d('mcp__Claude_Browser__browser_batch', { actions: [{ name: 'navigate', input: {} }] }), '1 step: Open a web page');
assert.equal(d('computer_batch', { actions: [{ action: 'teleport' }] }), '1 step: teleport');

// Claude desktop / Claude Code client tools, by exact name.
assert.equal(d('mcp__computer-use__screenshot', {}), 'Take a screenshot');
assert.equal(d('mcp__computer-use__wait', { duration: 2 }), 'Wait 2 s');
assert.equal(d('mcp__computer-use__open_application', { app: 'Notes' }), 'Open Notes');
assert.equal(d('mcp__Claude_Browser__computer', { action: 'type', text: 'hello world, a long string' }), 'Type “hello world, a lo...”');
assert.equal(d('mcp__Claude_Browser__computer', { action: 'scroll', scroll_direction: 'down' }), 'Scroll down');
assert.equal(d('mcp__Claude_Browser__computer', { action: 'left_click', action_summary: 'Opens the menu' }), 'Opens the menu');
assert.equal(d('mcp__claude-in-chrome__javascript_tool', { text: 'document.title' }), 'Run a script on the page');
assert.equal(d('mcp__Claude_Browser__find', { query: 'Sign in' }), 'Find “Sign in” on the page');
assert.equal(d('mcp__Claude_Code_iOS_Simulator__control', { action: 'open_url' }), 'Simulator: open url');
assert.equal(d('mcp__ccd_turn__update_plan', { items: [{}, {}, {}], scope: 'continuation' }), 'Update the plan (3 steps)');
assert.equal(d('mcp__ccd_turn__wrap_up', { recap: 'finished' }), 'Wrap up');
assert.equal(d('Artifact', { file_path: '/s/report/index.html', url: 'x' }), 'Publish report/index.html');
assert.equal(d('SendUserFile', { files: ['/a/b/c.png', '/a/b/d.png'] }), 'Send b/c.png (+1 more)');
assert.equal(d('AskUserQuestion', { questions: [{ question: 'Which branch?' }] }), 'Ask you: Which branch?');
assert.equal(d('TaskUpdate', { taskId: '4', status: 'in_progress' }), 'Mark task #4 as in progress');
assert.equal(inFrench('TaskUpdate', { taskId: '4', status: 'completed' }), 'Marquer la tâche #4 comme terminée');
assert.equal(d('TaskCreate', { subject: 'Write tests', activeForm: 'Writing tests' }), 'Add a task: Write tests');
assert.equal(d('sleep', '{"duration_ms":20000}'), 'Wait 20 s');
assert.equal(inFrench('sleep', '{"duration_ms":20000}'), 'Attendre 20 s');
assert.equal(d('wait', { cell_id: 3, yield_time_ms: 1000 }), 'Wait for the command to finish');
assert.equal(d('spawn_agent', { task_name: 'review_tool_descriptions', message: 'x' }), 'Hand a task to a helper: review tool descriptions');

// No guessing: unknown names, wrong input shapes and loose name matches return null.
for (const [name, input] of [
  ['mcp__server__edit_everything', { path: '/a/b.ts' }], ['Read', {}], ['Read', { file_path: 42 }], ['Bash', { command: '' }],
  ['computer_batch', { actions: [{ action: 'wait' }, {}] }], ['some_batch', { actions: [{ action: 'wait' }] }],
  ['exec', 'const x = 1'], ['exec', { cmd: 'ls' }], ['exec', 'await tools.unknown_tool({cmd:"ls"})'],
  ['mcp__x__navigate', { url: 'not a url' }], ['mcp__unknown__navigate', { url: 'https://example.com' }],
  ['mcp__server__Read', { file_path: '/repo/app.ts' }], ['Read', [{ file_path: '/repo/app.ts' }]], ['Read', '{broken json'],
  ['wrap_up', { recap: 'finished' }], ['Bash', { command: ['git', 'status'] }], ['WebFetch', { url: 'javascript:alert(1)' }],
  ['mcp__computer-use__wait', {}], ['mcp__Claude_Browser__computer', { action: 'teleport' }], ['mcp__other__screenshot', {}],
  ['sleep', {}], ['wait', {}],
] as Array<[string, unknown]>) assert.equal(d(name, input), null, `${name} should not be described`);

// Command extraction: skip prefixes, cut at operators, redact secrets.
assert.equal(firstCommand('set -e; cd "/a b" && FOO=1 sudo npm run build && echo done'), 'npm run build');
assert.equal(firstCommand("cat <<'EOF'\nbody\nEOF"), 'cat');
assert.equal(firstCommand("S=/tmp/x && cat > $S/a.ts <<'EOF'\nbody\nEOF"), 'cat > $S/a.ts');
assert.equal(firstCommand('K="/a b"; ls $K'), 'ls $K');
assert.equal(firstCommand('cd /repo\ngit status'), 'git status');
assert.equal(cmd('set -e\nmkdir -p /tmp/a/b\ncp x y'), 'Create the folder a/b');
assert.equal(firstCommand("/bin/zsh -lc 'echo '\\''hi'\\'''"), "echo 'hi'");
assert.ok(firstCommand(`python3 -c "${'x'.repeat(200)}"`).length <= 80);
for (const command of [
  'tool --token "secret with spaces"', "tool --password='secret with spaces'",
  'curl -H "Authorization: Bearer secret123" https://example.com', 'tool password=secret123', 'tool sk-secret123456789',
]) assert.ok(!firstCommand(command).includes('secret'), `Secret leaked from: ${command}`);

// Raw JSON-string inputs (Codex/ACP) are parsed.
assert.equal(d('Read', JSON.stringify({ file_path: '/a/b/c.ts' })), 'Read b/c.ts');

// Every key the rules emit exists in the messages.
for (const command of ['pwd', 'cd x', 'ls', 'find .', 'cat', 'sed -i x', 'rg', 'git', 'git status', 'git grep x', 'git ls-files', 'gh pr', 'npx tsc',
  'tsc', 'eslint', 'prettier', 'electron-builder', 'xcodebuild', 'node x.js', 'python3 -m http.server', 'node --test', 'curl', 'wget https://a.b',
  'open', 'open x', 'rm', 'mkdir', 'touch', 'touch a', 'cp a b', 'mv a b', 'ln -s a b', 'chmod +x a', 'kill 1', 'ps', 'sleep x', 'echo hi',
  'echo hi > a', 'echo hi > $X', 'cat a b', 'cat a b c', 'cat > $X', 'which bun', 'which', 'codesign', 'docker ps', 'brew install x', 'brew list', 'jq .', 'diff a b', 'tar xf a', 'du -sh',
  'date', 'defaults read', 'osascript -e x', 'awk x', 'sqlite3 a', 'shasum a', 'bun remove x', 'bun x eslint', 'bun x.ts', 'yarn lint',
  'npm test', 'npx playwright test', 'for x', 'until x', 'test -f a', 'stat a', 'stat', 'ffmpeg -i a', 'Electron', 'bunx next build', 'npx tsx a.ts', 'git clone x', 'git stash', 'git rebase', 'git reset', 'git add .',
  'git pull', 'git branch', 'git switch x', 'git checkout x', 'git show', 'bun run x', 'bun run start', 'perl -pi -e x a', 'perl a.pl']) {
  collect(commandDescription(command));
}
for (const name of ['mcp__computer-use__zoom', 'mcp__computer-use__left_click', 'mcp__computer-use__double_click', 'mcp__computer-use__right_click',
  'mcp__computer-use__write_clipboard', 'mcp__claude_browser__read_page', 'mcp__claude_browser__tabs_create', 'mcp__claude_browser__tabs_select',
  'mcp__claude_browser__tabs_close', 'mcp__claude_browser__tabs_context', 'mcp__claude_browser__read_console_messages',
  'mcp__claude_browser__read_network_requests', 'mcp__claude_browser__resize_window', 'mcp__claude_browser__preview_stop', 'TaskStop',
  'ExitPlanMode', 'wait_agent', 'list_agents', 'mcp__ccd_turn__update_plan', 'Artifact']) collect(describeToolUse({ name, input: {} }));
for (const [name, input] of [
  ['mcp__computer-use__app_list_windows', { app: 'x' }], ['mcp__computer-use__app_menu', { app: 'x' }], ['mcp__computer-use__app_ax_find', { title_contains: 'x' }],
  ['mcp__computer-use__type', { text: 'x' }], ['mcp__computer-use__key', { text: 'x' }], ['mcp__computer-use__scroll', {}],
  ['mcp__claude_browser__computer', { action: 'scroll', scroll_direction: 'up' }], ['mcp__claude_browser__computer', { action: 'scroll', scroll_direction: 'left' }],
  ['mcp__claude_browser__computer', { action: 'scroll', scroll_direction: 'right' }], ['mcp__claude_browser__computer', { action: 'triple_click' }],
  ['mcp__claude_browser__computer', { action: 'left_click_drag' }], ['mcp__claude_browser__computer', { action: 'hover' }],
  ['mcp__claude_browser__preview_start', { name: 'web' }], ['mcp__claude_browser__resize_window', { preset: 'mobile' }],
  ['Artifact', { action: 'read' }], ['send_message', { target: 'a' }], ['followup_task', { target: 'a' }], ['interrupt_agent', { target: 'a' }],
  ['TaskUpdate', { taskId: '1', status: 'pending' }], ['TaskUpdate', { taskId: '1', status: 'deleted' }],
  ['computer_batch', { actions: ['find', 'form_input', 'read_page', 'javascript_tool', 'get_page_text', 'wait', 'x', 'y'].map((action) => ({ action })) }],
  ['exec', 'tools.write_stdin({chars:"x"})'], ['grep', { pattern: 'x' }],
] as Array<[string, unknown]>) collect(describeToolUse({ name, input }));
const missing = [...produced].filter((key) => !(key in locales.en));
assert.deepEqual(missing, [], `Message keys missing: ${missing.join(', ')}`);

console.log(`tool descriptions: OK (${Object.keys(locales.en).length} messages × 3 locales, ${produced.size} keys exercised)`);
