// Shell scripts for the OpenBot App Store app.
//
// Kept out of `openbot-installer.ts` for the same reason Postiz keeps them out
// of its installer: a script is a value that can be asserted on in a test
// without a Docker daemon, a network, or a spawned process.
//
// Posix only (macOS and Linux). OpenBot's own tooling is bash and its images
// build from a Playwright base; a PowerShell mirror is a separate piece of work
// and `openbotPlatformError()` says so rather than failing halfway through an
// install. See lib/postiz-shell.ts for the dual-target pattern to follow when
// Windows support is added.

import { OPENBOT_REPO_DIR } from './paths';

/** The upstream commit every install is built from. */
export const OPENBOT_UPSTREAM_REPO = 'https://github.com/CopilotKit/openbot.git';

/**
 * Pinned rather than tracking `main`, because OpenBot is alpha and its two
 * services are consumed here through their HTTP contracts — the supervisor's
 * four verbs and the computer's routes. A silent upstream rename would turn
 * into a dashboard that reports every bot as unreachable. Bump this, then run
 * `bun run verify:openbot-live` before shipping it.
 *
 * v0.0.4, 2026-08-22.
 */
export const OPENBOT_PINNED_COMMIT = '6826e11afd52f03c30af2d873203792acad95f63';

/**
 * The namespace the app's own supervisor derives its container names from.
 *
 * Short on purpose, and checked by the verification script: the name becomes
 * `<namespace>-computer-<botId>`, a coworker's botId is `agent_<uuid>` at 42
 * characters, and a DNS label stops at 63 — which is how the app reaches these,
 * by name. Measured against the running stack: 65 characters never resolves,
 * 59 does.
 *
 * Kept here rather than only in the compose file because uninstall and
 * stop-all have to find these containers too, and a namespace they did not
 * know about is a namespace whose containers and volumes are left behind.
 */
export const OPENBOT_APP_NAMESPACE = 'openbotcw';

export interface OpenbotShellInvocation {
  command: string;
  args: string[];
}

export function openbotShellInvocation(script: string): OpenbotShellInvocation {
  return { command: 'bash', args: ['-lc', script] };
}

/** Non-null when this platform cannot run the stack at all. */
export function openbotPlatformError(platform: string = process.platform): string | null {
  if (platform === 'win32') {
    return 'OpenBot is not available on Windows yet. It needs the bash installer and the Playwright-based container image; both are macOS and Linux only for now.';
  }
  return null;
}

export const OPENBOT_DOCKER_PROBE = {
  ok: '__CORTEX_OPENBOT_DOCKER_OK__',
  missing: '__CORTEX_OPENBOT_DOCKER_MISSING__',
  stopped: '__CORTEX_OPENBOT_DOCKER_STOPPED__',
  composeMissing: '__CORTEX_OPENBOT_DOCKER_COMPOSE_MISSING__',
} as const;

export function openbotDockerProbeScript(): string {
  return [
    `if ! command -v docker >/dev/null 2>&1; then echo ${OPENBOT_DOCKER_PROBE.missing}; exit 0; fi`,
    `if ! docker info >/dev/null 2>&1; then echo ${OPENBOT_DOCKER_PROBE.stopped}; exit 0; fi`,
    'if ! docker compose version >/dev/null 2>&1 && ! command -v docker-compose >/dev/null 2>&1; then',
    `  echo ${OPENBOT_DOCKER_PROBE.composeMissing}; exit 0`,
    'fi',
    `echo ${OPENBOT_DOCKER_PROBE.ok}`,
  ].join('\n');
}

/** Resolve `docker compose` vs the standalone `docker-compose`, once. */
const RESOLVE_COMPOSE = [
  'if docker compose version >/dev/null 2>&1; then COMPOSE="docker compose";',
  'elif command -v docker-compose >/dev/null 2>&1; then COMPOSE="docker-compose";',
  'else echo "[Cortex] Docker Compose is required but was not found." >&2; exit 1; fi',
].join('\n');

const REQUIRE_DOCKER = [
  'echo "[Cortex] Checking Docker."',
  'if ! command -v docker >/dev/null 2>&1; then',
  '  echo "[Cortex] Docker is required but was not found. Install Docker Desktop (https://www.docker.com/products/docker-desktop/) and retry." >&2',
  '  exit 1',
  'fi',
  'if ! docker info >/dev/null 2>&1; then',
  '  echo "[Cortex] Docker is installed but not running. Start Docker Desktop and retry." >&2',
  '  exit 1',
  'fi',
  RESOLVE_COMPOSE,
].join('\n');

/**
 * The install.
 *
 * Upstream publishes no images, so this clones the pinned commit and builds.
 * The first build is slow — the computer image is Playwright's Chromium base —
 * and the phase echoes below are what the Store card's progress bar reads.
 *
 * The checkout is left byte-identical to the pinned commit: `git checkout
 * --detach` after a hard reset, never a merge, so a half-applied local change
 * can never end up in an image. Everything Cortex generates lives in the parent
 * directory, so this is always safe to blow away and re-clone.
 */
export function openbotInstallScript(supervisorPort: number, repoDir: string = OPENBOT_REPO_DIR): string {
  return [
    'set -o pipefail',
    REQUIRE_DOCKER,
    // Port preflight, with the same own-stack exception Postiz needs: Docker
    // Desktop can resume our own supervisor by itself, and a port held by the
    // container we are about to replace is not a conflict.
    `PORT=${supervisorPort}`,
    'if command -v lsof >/dev/null 2>&1; then',
    '  HOLDER=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | head -1)',
    '  OWN=$(docker ps --filter "name=^cortex-openbot-supervisor$" --filter "status=running" --format "{{.Names}}" 2>/dev/null)',
    '  if [ -n "$HOLDER" ] && [ -z "$OWN" ]; then',
    '    NAME=$(ps -p "$HOLDER" -o comm= 2>/dev/null || echo "another process")',
    '    echo "[Cortex] Port $PORT is already in use by $NAME. Change the OpenBot port in its Store settings, or free the port, then retry." >&2',
    '    exit 1',
    '  fi',
    'fi',
    'echo "[Cortex] Fetching OpenBot source."',
    'if ! command -v git >/dev/null 2>&1; then',
    '  echo "[Cortex] git is required but was not found." >&2',
    '  exit 1',
    'fi',
    `REPO=${JSON.stringify(repoDir)}`,
    'if [ -d "$REPO/.git" ]; then',
    `  git -C "$REPO" fetch --depth 1 origin ${OPENBOT_PINNED_COMMIT} || exit 1`,
    'else',
    '  rm -rf "$REPO"',
    '  mkdir -p "$REPO"',
    '  git -C "$REPO" init -q || exit 1',
    `  git -C "$REPO" remote add origin ${OPENBOT_UPSTREAM_REPO} || exit 1`,
    `  git -C "$REPO" fetch --depth 1 origin ${OPENBOT_PINNED_COMMIT} || exit 1`,
    'fi',
    // Hard reset then detach: the checkout must be exactly the pinned commit,
    // never the pinned commit plus whatever a previous run left behind.
    'git -C "$REPO" reset --hard FETCH_HEAD -q || exit 1',
    'git -C "$REPO" clean -fdq || exit 1',
    `git -C "$REPO" checkout --detach ${OPENBOT_PINNED_COMMIT} -q || exit 1`,
    `HEAD=$(git -C "$REPO" rev-parse HEAD)`,
    `if [ "$HEAD" != "${OPENBOT_PINNED_COMMIT}" ]; then`,
    `  echo "[Cortex] The OpenBot checkout is at $HEAD, not the pinned ${OPENBOT_PINNED_COMMIT}." >&2`,
    '  exit 1',
    'fi',
    'echo "[Cortex] Building bot images. The first build downloads Chromium and takes several minutes."',
    '$COMPOSE --env-file openbot.env build agent-computer supervisor || exit 1',
    'echo "[Cortex] Starting supervisor."',
    // Only the supervisor. `agent-computer` is an image, not a service to run;
    // the supervisor starts a copy of it per bot.
    '$COMPOSE --env-file openbot.env up -d supervisor || exit 1',
    'echo "[Cortex] Waiting for supervisor."',
    'for i in $(seq 1 60); do',
    `  if curl -fsS "http://127.0.0.1:${supervisorPort}/health" >/dev/null 2>&1; then`,
    '    echo "[Cortex] OpenBot stack started."',
    '    exit 0',
    '  fi',
    '  sleep 2',
    'done',
    'echo "[Cortex] The supervisor did not answer /health within two minutes." >&2',
    '$COMPOSE --env-file openbot.env logs --tail 50 supervisor >&2 || true',
    'exit 1',
  ].join('\n');
}

/**
 * The uninstall.
 *
 * Per-bot containers are NOT compose services — the supervisor created them —
 * so `compose down` alone would leave one container and two volumes per bot
 * behind. They are found by the owner label rather than by name, which is the
 * same rule the supervisor itself uses, so nothing outside this stack is ever
 * touched even if a name looks familiar.
 */
export function openbotUninstallScript(namespace: string): string {
  // Both pools. Cortex's bots and the app's coworkers are made by two
  // supervisors under two namespaces, and removing by one label leaves the
  // other's containers and volumes on the machine — gigabytes, silently.
  const namespaces = [namespace, OPENBOT_APP_NAMESPACE];
  const filters = namespaces.map((one) => `--filter label=openbot.supervisor=true --filter label=openbot.namespace=${one}`);
  return [
    'set -o pipefail',
    'if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then',
    // Nothing to remove that we can reach, and refusing here would leave the
    // product permanently uninstallable whenever Docker is off.
    '  echo "[Cortex] Docker is not running; removing local OpenBot files only."',
    '  exit 0',
    'fi',
    RESOLVE_COMPOSE,
    'echo "[Cortex] Stopping bot computers."',
    ...filters.flatMap((one) => [
      `CONTAINERS=$(docker ps -aq ${one} 2>/dev/null)`,
      'if [ -n "$CONTAINERS" ]; then docker rm -f $CONTAINERS >/dev/null 2>&1 || true; fi',
    ]),
    'echo "[Cortex] Removing bot volumes."',
    ...filters.flatMap((one) => [
      `VOLUMES=$(docker volume ls -q ${one} 2>/dev/null)`,
      'if [ -n "$VOLUMES" ]; then docker volume rm -f $VOLUMES >/dev/null 2>&1 || true; fi',
    ]),
    'echo "[Cortex] Stopping supervisor."',
    // `--profile intelligence` so the optional app container and its named
    // volumes are included; without the profile `down -v` cannot see them and
    // the audit database survives an uninstall.
    'if [ -f openbot.env ]; then $COMPOSE --env-file openbot.env --profile intelligence down -v --remove-orphans >/dev/null 2>&1 || true; fi',
    'echo "[Cortex] OpenBot stack removed."',
  ].join('\n');
}

/**
 * Stop everything: every bot's computer, then the supervisor.
 *
 * `docker stop`, not the `rm` uninstall uses — a bot's profile and workspace
 * are named volumes and untouched either way, but the containers themselves
 * survive too, stopped rather than gone. That is what lets "Start everything"
 * bring the supervisor back without rebuilding a single bot: the supervisor's
 * own `ensure()` finds the same container next time a session asks for that
 * bot and starts it again, the same "no browser running until it's needed"
 * rule a single bot's own Stop browser button already follows.
 */
export function openbotStopAllScript(namespace: string): string {
  // Both pools, for the same reason uninstall covers both: "stop everything"
  // that left a coworker's browser running would be a lie told by a button.
  const filters = [namespace, OPENBOT_APP_NAMESPACE]
    .map((one) => `--filter label=openbot.supervisor=true --filter label=openbot.namespace=${one}`);
  return [
    'set -o pipefail',
    'if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then',
    '  echo "[Cortex] Docker is not running; nothing to stop."',
    '  exit 0',
    'fi',
    RESOLVE_COMPOSE,
    'echo "[Cortex] Stopping bot computers."',
    ...filters.flatMap((one) => [
      `CONTAINERS=$(docker ps -q ${one} 2>/dev/null)`,
      'if [ -n "$CONTAINERS" ]; then docker stop $CONTAINERS >/dev/null 2>&1 || true; fi',
    ]),
    'echo "[Cortex] Stopping supervisor."',
    // Both supervisors: the app's is behind the profile, so it is named
    // explicitly rather than left to a bare `stop`.
    'if [ -f openbot.env ]; then $COMPOSE --env-file openbot.env --profile intelligence stop supervisor supervisor-app >/dev/null 2>&1 || true; fi',
    'echo "[Cortex] OpenBot stack stopped."',
  ].join('\n');
}

/**
 * Start everything back up — the supervisor, and nothing else. A bot's
 * computer stays stopped until a session actually asks for it; bringing every
 * bot back regardless of whether anyone is about to use it would spend a
 * gigabyte of Chromium per bot for nothing. Rebuilds nothing: the images the
 * install already built are reused as they are.
 */
export function openbotStartAllScript(supervisorPort: number): string {
  return [
    'set -o pipefail',
    REQUIRE_DOCKER,
    'echo "[Cortex] Starting supervisor."',
    '$COMPOSE --env-file openbot.env up -d supervisor || exit 1',
    'echo "[Cortex] Waiting for supervisor."',
    'for i in $(seq 1 60); do',
    `  if curl -fsS "http://127.0.0.1:${supervisorPort}/health" >/dev/null 2>&1; then`,
    '    echo "[Cortex] OpenBot stack started."',
    '    exit 0',
    '  fi',
    '  sleep 2',
    'done',
    'echo "[Cortex] The supervisor did not answer /health within two minutes." >&2',
    '$COMPOSE --env-file openbot.env logs --tail 50 supervisor >&2 || true',
    'exit 1',
  ].join('\n');
}

/** Apply changed settings without a rebuild. */
export function openbotRestartScript(): string {
  return [
    'set -o pipefail',
    REQUIRE_DOCKER,
    'echo "[Cortex] Restarting supervisor."',
    '$COMPOSE --env-file openbot.env up -d supervisor || exit 1',
    'echo "[Cortex] Supervisor restarted."',
  ].join('\n');
}

/**
 * Build and start the full OpenBot app.
 *
 * Separate from the install because it is optional and expensive: the root
 * Dockerfile produces a ~5 GB image (Playwright's Chromium base, plus a
 * PostgreSQL and the built React app), so a deployment with no CopilotKit key
 * must never pay for it. The compose profile is what keeps `up -d supervisor`
 * from touching it.
 */
export function openbotIntelligenceUpScript(appPort: number): string {
  return [
    'set -o pipefail',
    REQUIRE_DOCKER,
    `PORT=${appPort}`,
    'if command -v lsof >/dev/null 2>&1; then',
    '  HOLDER=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | head -1)',
    '  OWN=$(docker ps --filter "name=^cortex-openbot-app$" --filter "status=running" --format "{{.Names}}" 2>/dev/null)',
    '  if [ -n "$HOLDER" ] && [ -z "$OWN" ]; then',
    '    NAME=$(ps -p "$HOLDER" -o comm= 2>/dev/null || echo "another process")',
    '    echo "[Cortex] Port $PORT is already in use by $NAME. Change the OpenBot app port in Settings, or free the port, then retry." >&2',
    '    exit 1',
    '  fi',
    'fi',
    'echo "[Cortex] Building the OpenBot app. This is a large image and the first build takes a while."',
    '$COMPOSE --env-file openbot.env --profile intelligence build openbot-app || exit 1',
    'echo "[Cortex] Starting the OpenBot app."',
    // `openbot-app` alone would still pull `supervisor-app` in through
    // depends_on, but naming it says out loud that turning this on starts a
    // second supervisor — and makes the symmetry with the stop below visible.
    '$COMPOSE --env-file openbot.env --profile intelligence up -d supervisor-app openbot-app || exit 1',
    'echo "[Cortex] Waiting for the OpenBot app."',
    // Longer than the supervisor's wait: this one migrates a database and
    // starts Chromium before it answers.
    'for i in $(seq 1 90); do',
    `  if curl -fsS "http://127.0.0.1:${appPort}/health" >/dev/null 2>&1; then`,
    '    echo "[Cortex] OpenBot app started."',
    '    exit 0',
    '  fi',
    '  sleep 2',
    'done',
    'echo "[Cortex] The OpenBot app did not answer /health within three minutes." >&2',
    '$COMPOSE --env-file openbot.env --profile intelligence logs --tail 80 openbot-app >&2 || true',
    'exit 1',
  ].join('\n');
}

/**
 * Stop the full OpenBot app, keeping its data.
 *
 * `stop`, not `down -v`: the volumes hold the audit trail and the coworker
 * records, and turning the feature off is not the same as discarding them.
 * The uninstall removes them, and says so.
 */
export function openbotIntelligenceDownScript(): string {
  return [
    'set -o pipefail',
    'if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then',
    '  echo "[Cortex] Docker is not running; nothing to stop."',
    '  exit 0',
    'fi',
    RESOLVE_COMPOSE,
    'echo "[Cortex] Stopping the OpenBot app."',
    // The app's supervisor goes too. Leaving it running would keep every
    // coworker's browser alive behind a feature the person just switched off.
    '$COMPOSE --env-file openbot.env --profile intelligence stop openbot-app supervisor-app || true',
    'echo "[Cortex] OpenBot app stopped."',
  ].join('\n');
}
