import { spawnSync } from 'child_process';

// Live end-to-end check for the OpenBot app. Needs Docker running and OpenBot
// installed; the hermetic counterpart is scripts/verify-openbot-appstore.ts.
//
// It drives the real thing in the order a person would: supervisor health,
// start a throwaway bot, navigate, snapshot, click something that policy
// forbids, then tear the bot down. The refusal is the point — a stack where
// everything succeeds has not shown that the gateway is in the path.
//
//   bun run verify:openbot-live

const BOT_ID = 'cortexverify';

function step(what: string) {
  console.log(`\n— ${what}`);
}

async function main() {
  const config = await import('../lib/openbot-config');
  const client = await import('../lib/openbot-client');
  const policy = await import('../lib/openbot-policy');

  if (!config.openbotInstalled()) {
    throw new Error('OpenBot is not installed. Install it from the App Store first.');
  }
  const docker = spawnSync('docker', ['info'], { stdio: 'ignore' });
  if (docker.status !== 0) {
    throw new Error('Docker is not running. Start Docker Desktop and try again.');
  }

  step('supervisor health');
  const health = await client.supervisorHealth();
  console.log(`   status ${health.status}, docker ${health.docker ? 'reachable' : 'unreachable'}`);
  if (!health.docker) throw new Error('the supervisor cannot reach Docker');

  const previousPolicy = policy.loadPolicy();
  try {
    step(`starting bot ${BOT_ID} (first run pulls nothing but does start Chromium)`);
    const computer = await client.ensureComputer(BOT_ID);
    console.log(`   ${computer.container} on ${computer.url}`);
    if (!computer.url) throw new Error('the supervisor reported no address for the bot');

    step('navigate');
    const navigated = await client.act(BOT_ID, 'navigate', { url: 'https://example.com/' });
    if (!navigated.ok) throw new Error(`navigation failed: ${JSON.stringify(navigated.body)}`);
    console.log(`   ${String(navigated.body.title ?? '')}`);

    step('snapshot');
    const snapshot = await client.act(BOT_ID, 'snapshot');
    if (!snapshot.ok) throw new Error(`snapshot failed: ${JSON.stringify(snapshot.body)}`);
    const elements = (snapshot.body.elements ?? []) as Array<{ ref: string; role: string; name: string }>;
    console.log(`   ${elements.length} elements`);
    if (elements.length === 0) throw new Error('the snapshot found nothing to act on');

    step('screenshot');
    const shot = await client.act(BOT_ID, 'screenshot');
    if (!shot.ok || typeof shot.body.base64 !== 'string') throw new Error('screenshot failed');
    console.log(`   ${Math.round(String(shot.body.base64).length / 1024)} KB of PNG at ${String(shot.body.url)}`);

    step('repeated calls do not flood the trail');
    // `ensure` is a no-op on a running bot, and auditing it unconditionally
    // wrote a row per call — the dashboard polls control every two seconds, so
    // the trail filled with `computer.ensured` and buried the refusals it
    // exists to show.
    const audit = await import('../lib/openbot-audit');
    const before = audit.readAudit(500, BOT_ID).filter((row) => row.event === 'computer.ensured').length;
    for (let i = 0; i < 5; i += 1) await client.controlState(BOT_ID);
    const after = audit.readAudit(500, BOT_ID).filter((row) => row.event === 'computer.ensured').length;
    if (after !== before) throw new Error(`five polls wrote ${after - before} ensure rows; they should write none`);
    console.log(`   five polls, ${after - before} new ensure rows`);

    step('the gateway refuses what the policy forbids');
    // Deny this bot everything, then try the click that just worked. A stack
    // where the refusal does not happen is a stack where the gateway is not in
    // the path, and every green step above would still have been green.
    policy.savePolicy({ mode: 'enforce', deny: [`bot.id == "${BOT_ID}"`], allow: ['true'] });
    const refused = await client.act(BOT_ID, 'click', { ref: elements[0].ref });
    if (refused.ok) throw new Error('the gateway forwarded an action the policy denied');
    if (refused.decision.source !== 'deny') throw new Error('the refusal was not attributed to the deny list');
    console.log(`   refused: ${refused.decision.reason}`);

    step('and the refusal is in the trail');
    const rows = audit.readAudit(5, BOT_ID);
    if (rows[0]?.event !== 'action.refused') throw new Error('the refusal was not recorded');
    console.log(`   ${rows[0].event} · ${rows[0].matched}`);
  } finally {
    policy.savePolicy(previousPolicy);
    step('cleaning up');
    try {
      await client.resetComputer(BOT_ID);
      console.log('   bot removed');
    } catch (error) {
      console.log(`   could not remove the bot: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  console.log('\nOpenBot live verification passed.');
}

await main();
