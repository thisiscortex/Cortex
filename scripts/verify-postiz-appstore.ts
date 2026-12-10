import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

// Isolate all Postiz state under throwaway dirs before importing app modules.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-postiz-verify-'));
process.env.CORTEX_POSTIZ_DIR = path.join(root, 'postiz');
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

try {
  // 1. Bundled assets present (they must ship in scripts/ for the packaged app).
  const composeTemplate = path.join(process.cwd(), 'scripts', 'postiz', 'docker-compose.yml');
  const mcpServer = path.join(process.cwd(), 'scripts', 'postiz-mcp', 'server.mjs');
  assert(fs.existsSync(composeTemplate), 'bundled docker-compose.yml missing');
  assert(fs.existsSync(mcpServer), 'bundled postiz-mcp/server.mjs missing');
  const compose = fs.readFileSync(composeTemplate, 'utf8');
  assert(/postiz-app/.test(compose), 'compose does not reference the postiz-app image');
  assert(/postiz-postgres/.test(compose) && /postiz-redis/.test(compose), 'compose missing postgres/redis');
  // Current Postiz requires a self-hosted Temporal; assert the service is present
  // and gated by a healthcheck, but that we never point at Temporal Cloud.
  assert(/temporalio\//i.test(compose), 'compose missing the self-hosted Temporal service');
  assert(/postiz-temporal:\s*$/m.test(compose), 'compose missing the postiz-temporal service key');
  assert(!/TEMPORAL_API_KEY/i.test(compose), 'compose must not reference Temporal Cloud (TEMPORAL_API_KEY)');

  // 2. Catalog registration.
  const appstore = await import('../lib/appstore');
  assert(appstore.POSTIZ_PRODUCT_ID === 'postiz', 'POSTIZ_PRODUCT_ID mismatch');
  assert(
    appstore.BUNDLED_APP_STORE_PRODUCTS.some((p) => p.id === appstore.POSTIZ_PRODUCT_ID && p.installer === 'script'),
    'Postiz missing from bundled catalog or not a script installer',
  );
  assert(appstore.KNOWN_PRODUCT_IDS.has(appstore.POSTIZ_PRODUCT_ID), 'Postiz not in KNOWN_PRODUCT_IDS');

  const paths = await import('../lib/paths');
  const config = await import('../lib/postiz-config');
  const installer = await import('../lib/postiz-installer');
  const mcp = await import('../lib/postiz-mcp');
  const settings = await import('../lib/settings');

  assert(installer.postizDockerPreflightError('__CORTEX_DOCKER_OK__') === null, 'running Docker should pass preflight');
  assert(installer.postizDockerPreflightError('__CORTEX_DOCKER_MISSING__')?.includes('not installed'), 'missing Docker guidance is not actionable');
  assert(installer.postizDockerPreflightError('__CORTEX_DOCKER_STOPPED__')?.includes('not running'), 'stopped Docker guidance is not actionable');
  assert(installer.postizDockerPreflightError('__CORTEX_DOCKER_COMPOSE_MISSING__')?.includes('Compose'), 'missing Compose guidance is not actionable');

  // 3. MCP spawn spec is gated: not installed → null.
  assert(mcp.postizMcpSpawnSpec() === null, 'MCP spec should be null before install');

  // 4. Config round-trip. The key is a secret and must never be echoed back.
  const saved = config.savePostizConfig({ port: 5123, apiKey: 'pos_secret_key' });
  assert(saved.port === 5123, 'port not persisted');
  assert(saved.apiKey.configured === true, 'apiKey should read as configured');
  assert(!JSON.stringify(saved).includes('pos_secret_key'), 'raw API key leaked into the view');
  assert(saved.mcpUrl === 'http://127.0.0.1:5123/api/mcp', `unexpected mcpUrl ${saved.mcpUrl}`);
  assert(saved.openUrl === 'http://localhost:5123', `unexpected openUrl ${saved.openUrl}`);

  // Installed flag alone is not enough — the compose file must exist too.
  const current = settings.loadSettings();
  settings.saveSettings({
    ...current,
    installedProducts: { ...current.installedProducts, [appstore.POSTIZ_PRODUCT_ID]: true },
  });
  assert(mcp.postizMcpSpawnSpec() === null, 'MCP spec should be null without the compose file');
  fs.mkdirSync(paths.POSTIZ_DIR, { recursive: true });
  fs.writeFileSync(paths.POSTIZ_COMPOSE_FILE, compose);

  // 5. Now fully installed + key saved → a usable spec with the key in env only.
  const spec = mcp.postizMcpSpawnSpec();
  assert(spec !== null, 'MCP spec should resolve once installed with a key');
  assert(spec!.env.POSTIZ_API_KEY === 'pos_secret_key', 'API key missing from MCP env');
  assert(spec!.env.POSTIZ_MCP_URL === 'http://127.0.0.1:5123/api/mcp', 'MCP url missing from env');
  assert(spec!.serverPath.endsWith(path.join('postiz-mcp', 'server.mjs')), 'unexpected MCP server path');

  const codexArgs = mcp.codexPostizMcpArgs(spec!);
  assert(codexArgs.some((a) => a.includes('mcp_servers.postiz.command')), 'codex args missing postiz command');

  // Clearing the key re-gates the MCP.
  const cleared = config.savePostizConfig({ clearApiKey: true });
  assert(cleared.apiKey.configured === false, 'key not cleared');
  assert(mcp.postizMcpSpawnSpec() === null, 'MCP spec should be null after clearing the key');

  // 5b. Provider .env config (postiz.local.env): fields + upsert/read + redaction.
  const fields = await import('../lib/postiz-config-fields');
  assert(fields.POSTIZ_FIELD_GROUPS.length > 0, 'no provider field groups');
  assert(fields.POSTIZ_CURATED_KEYS.has('FACEBOOK_APP_ID'), 'FACEBOOK_APP_ID not curated');
  assert(fields.POSTIZ_FIELD_GROUPS.find((group) => group.id === 'instagram')?.fields.some((field) => field.key === 'FACEBOOK_APP_ID'), 'Instagram Business must share the Facebook app credentials');
  assert(fields.POSTIZ_FIELD_GROUPS.find((group) => group.id === 'instagram-standalone')?.fields.some((field) => field.key === 'INSTAGRAM_APP_ID'), 'Instagram Standalone credentials missing');
  assert(fields.POSTIZ_FIELD_GROUPS.find((group) => group.id === 'instagram-standalone')?.capture === false, 'Instagram Standalone Grab values must be disabled');
  const expectedPostizDocs: Record<string, string> = {
    facebook: 'facebook',
    instagram: 'instagram',
    'instagram-standalone': 'instagram',
    x: 'x-twitter',
    linkedin: 'linkedin',
    youtube: 'youtube',
    tiktok: 'tiktok',
    threads: 'threads',
    reddit: 'reddit',
    pinterest: 'pinterest',
    discord: 'discord',
    telegram: 'telegram',
    mastodon: 'mastodon',
    'linkedin-page': 'linkedin',
    'google-my-business': 'google-my-business',
    dribbble: 'dribbble',
    slack: 'slack',
    mewe: 'mewe',
    whop: 'whop',
    bluesky: 'bluesky',
    farcaster: 'farcaster',
    skool: 'skool',
  };
  assert(fields.POSTIZ_FIELD_GROUPS.every((group) => {
    const expectedGuide = expectedPostizDocs[group.id];
    return expectedGuide
      ? group.docsUrl === `https://docs.postiz.com/providers/${expectedGuide}`
      : group.docsUrl === undefined;
  }), 'Provider guide availability must match the verified Postiz documentation');
  assert(!fields.POSTIZ_FIELD_GROUPS.find((group) => group.id === 'hashnode')?.docsUrl, '404 provider guides must not render');
  assert(fields.POSTIZ_FIELD_GROUPS.filter((group) => group.capture === true).map((group) => group.id).join(',') === [
    'facebook',
    'instagram',
    'x',
    'linkedin',
    'youtube',
    'tiktok',
    'whop',
  ].join(','), 'Grab values provider UI allowlist changed unexpectedly');
  assert(fields.POSTIZ_SECRET_KEYS.has('FACEBOOK_APP_SECRET'), 'FACEBOOK_APP_SECRET not secret');
  assert(!fields.POSTIZ_SECRET_KEYS.has('FACEBOOK_APP_ID'), 'app id should not be a secret');
  assert(fields.findPostizField('X_API_SECRET')?.type === 'secret', 'X_API_SECRET field missing');
  assert(fields.POSTIZ_FIELD_GROUPS.find((group) => group.id === 'bluesky')?.fields.length === 0, 'direct Postiz channels must not invent environment fields');
  assert(fields.findPostizField('NEYNAR_SECRET_KEY')?.type === 'secret', 'Farcaster Neynar API key missing');
  assert(fields.POSTIZ_FIELD_GROUPS.find((group) => group.id === 'tumblr')?.fields.some((field) => field.key === 'TUMBLR_CLIENT_SECRET'), 'Tumblr credentials missing');

  const before = config.readPostizLocalEnv();
  assert(Object.keys(before.values).length === 0, 'local env should start empty');
  config.upsertPostizLocalEnvValues({ FACEBOOK_APP_ID: 'app-123', FACEBOOK_APP_SECRET: 'sekret-xyz' });
  const after = config.readPostizLocalEnv();
  assert(after.exists, 'postiz.local.env not created');
  assert(after.values.FACEBOOK_APP_ID === 'app-123' && after.values.FACEBOOK_APP_SECRET === 'sekret-xyz', 'provider values not persisted');
  // Upsert again: existing keys are rewritten in place, not duplicated.
  config.upsertPostizLocalEnvValues({ FACEBOOK_APP_ID: 'app-456' });
  const re = config.readPostizLocalEnv();
  assert(re.values.FACEBOOK_APP_ID === 'app-456' && re.values.FACEBOOK_APP_SECRET === 'sekret-xyz', 'in-place upsert failed');
  assert(fs.readFileSync(paths.POSTIZ_LOCAL_ENV_FILE, 'utf8').match(/^FACEBOOK_APP_ID=/gm)?.length === 1, 'duplicate key written');
  // The compose wires the optional local env file.
  assert(/postiz\.local\.env/.test(compose), 'compose does not load postiz.local.env');

  // 5c. Native provider capture is fixed/allowlisted and never accepts a
  // renderer-supplied expression or returns keys outside the provider plan.
  const require = createRequire(import.meta.url);
  const capture = require('../electron/postiz-provider-capture.js') as {
    capturePlan: (provider: string) => { origins: string[]; fields: Record<string, string[]> } | null;
    captureExpression: (plan: { fields: Record<string, string[]> }) => string;
    facebookCaptureExpression: (appId?: string, allowShowClick?: boolean, permissionsReady?: boolean, permissionAttempts?: string[]) => string;
    instagramCaptureExpression: (appId?: string, allowShowClick?: boolean, permissionsReady?: boolean, permissionAttempts?: string[]) => string;
    xCaptureExpression: (actionAttempts?: string[]) => string;
    linkedinCaptureExpression: (actionAttempts?: string[]) => string;
    youtubeCaptureExpression: (actionAttempts?: string[], setup?: { appName?: string; redirectUrl?: string }) => string;
    tiktokCaptureExpression: (revealAttempts?: string[], allowAppNavigation?: boolean) => string;
    whopCaptureExpression: (actionAttempts?: string[], setup?: { appName?: string; redirectUrl?: string }) => string;
    pageOriginAllowed: (url: string, plan: { origins: string[] }) => boolean;
    POSTIZ_FACEBOOK_PERMISSIONS: readonly string[];
    POSTIZ_INSTAGRAM_PERMISSIONS: readonly string[];
    sanitizeCapturedValues: (value: unknown, plan: { fields: Record<string, string[]> }) => Record<string, string>;
  };
  const linkedInPlan = capture.capturePlan('linkedin');
  assert(linkedInPlan, 'LinkedIn capture plan missing');
  for (const supportedProvider of ['facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'whop']) {
    assert(capture.capturePlan(supportedProvider), `${supportedProvider} capture plan missing`);
  }
  assert(typeof new Function(`return ${capture.captureExpression(linkedInPlan)}`) === 'function', 'capture expression is not valid JavaScript');
  assert(typeof new Function(`return ${capture.facebookCaptureExpression('123456789')}`) === 'function', 'Facebook helper expression is not valid JavaScript');
  assert(capture.facebookCaptureExpression('123456789', false).includes(',false,'), 'Facebook helper must support a read-only wait after its one Show click');
  assert(capture.POSTIZ_FACEBOOK_PERMISSIONS.join(',') === [
    'pages_show_list',
    'business_management',
    'pages_manage_posts',
    'pages_manage_engagement',
    'pages_read_engagement',
    'read_insights',
  ].join(','), 'Facebook permission allowlist must match Postiz FacebookProvider.scopes');
  const permissionExpression = capture.facebookCaptureExpression('123456789', true, false, ['pages_show_list']);
  assert(permissionExpression.includes('use_case_enum=PAGES_API'), 'Facebook helper must preflight the Pages API permission screen');
  assert(permissionExpression.includes('pages_show_list'), 'Facebook helper expression is missing its fixed permission allowlist');
  const instagramPlan = capture.capturePlan('instagram');
  assert(instagramPlan && 'FACEBOOK_APP_ID' in instagramPlan.fields && !('INSTAGRAM_APP_ID' in instagramPlan.fields), 'Instagram Business capture must return shared Facebook credentials');
  assert(typeof new Function(`return ${capture.instagramCaptureExpression('123456789')}`) === 'function', 'Instagram helper expression is not valid JavaScript');
  assert(capture.POSTIZ_INSTAGRAM_PERMISSIONS.join(',') === [
    'instagram_basic',
    'pages_show_list',
    'pages_read_engagement',
    'business_management',
    'instagram_content_publish',
    'instagram_manage_comments',
    'instagram_manage_insights',
  ].join(','), 'Instagram permission allowlist must match Postiz InstagramProvider.scopes');
  const instagramExpression = capture.instagramCaptureExpression('123456789', true, false, ['instagram_basic']);
  assert(instagramExpression.includes('use_case_enum=INSTAGRAM_BUSINESS') && instagramExpression.includes('/use_cases/customize/permissions/'), 'Instagram helper must open Meta’s Instagram Business permissions route');
  assert(instagramExpression.includes('instagram_content_publish'), 'Instagram helper expression is missing its fixed permission allowlist');
  assert(instagramExpression.includes('waiting-for-app-creation'), 'Meta helper must distinguish an empty app list');
  assert(instagramExpression.includes('__meta_permission_navigation__'), 'Meta helper is missing its one-shot permission navigation latch');
  assert(instagramExpression.includes('waiting-for-permission-page'), 'Meta helper must pause instead of repeating a redirected permission navigation');
  assert(instagramExpression.includes('__instagram_use_case__') && instagramExpression.includes('__instagram_permissions_tab__'), 'Instagram helper is missing one-shot use-case navigation');
  assert(instagramExpression.includes('navigateAfterReturn') && instagramExpression.includes('clickAfterReturn'), 'Meta helper must report one-shot state before navigation can destroy its execution context');
  assert(instagramExpression.includes('permissionTabUrl.searchParams.set') && instagramExpression.includes('selected_tab'), 'Instagram helper must open the Permissions tab through the stable use-case URL state');
  assert(instagramExpression.includes('permission-check-error') && instagramExpression.includes('permissions.length === 0'), 'Instagram helper must never bypass an empty permission allowlist');
  const xPlan = capture.capturePlan('x');
  assert(xPlan && 'X_API_KEY' in xPlan.fields && 'X_API_SECRET' in xPlan.fields, 'X capture plan must expose only its Postiz OAuth 1.0 credentials');
  assert(typeof new Function(`return ${capture.xCaptureExpression()}`) === 'function', 'X helper expression is not valid JavaScript');
  const readOnlyXExpression = capture.xCaptureExpression(['open-keys-and-tokens', 'show-oauth1-credentials']);
  assert(readOnlyXExpression.includes('waiting-for-user-regeneration') && readOnlyXExpression.includes('This invalidates the old key pair'), 'X helper must require the user to confirm destructive credential regeneration');
  assert(readOnlyXExpression.includes('waiting-for-app-selection') && readOnlyXExpression.includes('OAuth 1.0'), 'X helper must support explicit multi-app selection and scope capture to OAuth 1.0');
  assert(readOnlyXExpression.endsWith('(["open-keys-and-tokens","show-oauth1-credentials"])'), 'X helper must accept process-owned one-shot action latches');
  assert(linkedInPlan && 'LINKEDIN_CLIENT_ID' in linkedInPlan.fields && 'LINKEDIN_CLIENT_SECRET' in linkedInPlan.fields, 'LinkedIn capture plan must expose only its Postiz credentials');
  assert(typeof new Function(`return ${capture.linkedinCaptureExpression()}`) === 'function', 'LinkedIn helper expression is not valid JavaScript');
  const readOnlyLinkedInExpression = capture.linkedinCaptureExpression(['open-developer-apps', 'reveal-primary-client-secret']);
  assert(readOnlyLinkedInExpression.includes('clientIdInput') && readOnlyLinkedInExpression.includes('primaryClientSecret'), 'LinkedIn helper must recognize the Auth tab credential controls');
  assert(readOnlyLinkedInExpression.includes('waiting-for-app-selection') && readOnlyLinkedInExpression.includes('/auth'), 'LinkedIn helper must support explicit multi-app selection and Auth-tab navigation');
  assert(readOnlyLinkedInExpression.includes('waiting-for-user-regeneration') && readOnlyLinkedInExpression.includes('will not regenerate credentials automatically'), 'LinkedIn helper must leave credential regeneration to the user');
  assert(readOnlyLinkedInExpression.includes('/login?fromSignIn=true') && !readOnlyLinkedInExpression.includes('/uas/login?'), 'LinkedIn helper must recover from the unusable Developer Login page through the main LinkedIn sign-in page');
  assert(readOnlyLinkedInExpression.endsWith('(["open-developer-apps","reveal-primary-client-secret"])'), 'LinkedIn helper must accept process-owned one-shot action latches');
  const youtubePlan = capture.capturePlan('youtube');
  assert(youtubePlan && 'YOUTUBE_CLIENT_ID' in youtubePlan.fields && 'YOUTUBE_CLIENT_SECRET' in youtubePlan.fields, 'YouTube capture plan must expose only its Postiz OAuth credentials');
  assert(typeof new Function(`return ${capture.youtubeCaptureExpression()}`) === 'function', 'YouTube helper expression is not valid JavaScript');
  const readOnlyYouTubeExpression = capture.youtubeCaptureExpression(['open-google-credentials:postiz-project', 'create-google-oauth-client'], { appName: 'Cortex Postiz YouTube', redirectUrl: 'http://localhost:4300/integrations/social/youtube' });
  assert(readOnlyYouTubeExpression.includes('waiting-for-project-selection') && readOnlyYouTubeExpression.includes('open-oauth-client'), 'YouTube helper must require an explicit project and then follow the named OAuth client');
  assert(readOnlyYouTubeExpression.includes('GOCSPX-') && readOnlyYouTubeExpression.includes('apps\\.googleusercontent\\.com'), 'YouTube helper must capture Google OAuth credential formats only');
  assert(readOnlyYouTubeExpression.includes('matchingClient') && readOnlyYouTubeExpression.includes('appName.toLowerCase()'), 'YouTube helper must follow the reference flow and open only the OAuth client named for this setup');
  assert(readOnlyYouTubeExpression.includes('sameOriginDocuments') && readOnlyYouTubeExpression.includes('contentDocument'), 'YouTube helper must inspect Google Auth Platform controls in same-origin setup iframes');
  assert(readOnlyYouTubeExpression.includes('create-google-oauth-client') && readOnlyYouTubeExpression.includes('add-google-client-secret') && readOnlyYouTubeExpression.includes('authorized redirect URI'), 'YouTube helper must follow the OAuth Web client setup flow');
  assert(readOnlyYouTubeExpression.includes('Cortex Postiz YouTube') && readOnlyYouTubeExpression.includes('/integrations/social/youtube'), 'YouTube helper must receive the fixed Postiz client name and redirect URI from the native flow');
  assert(readOnlyYouTubeExpression.endsWith('(["open-google-credentials:postiz-project","create-google-oauth-client"],{"appName":"Cortex Postiz YouTube","redirectUrl":"http://localhost:4300/integrations/social/youtube"})'), 'YouTube helper must accept process-owned one-shot action latches and setup values');
  const tiktokPlan = capture.capturePlan('tiktok');
  assert(tiktokPlan && 'TIKTOK_CLIENT_ID' in tiktokPlan.fields && 'TIKTOK_CLIENT_SECRET' in tiktokPlan.fields, 'TikTok capture plan must expose only its Postiz credentials');
  assert(typeof new Function(`return ${capture.tiktokCaptureExpression()}`) === 'function', 'TikTok helper expression is not valid JavaScript');
  const readOnlyTikTokExpression = capture.tiktokCaptureExpression(['client key', 'client secret'], false);
  assert(readOnlyTikTokExpression.includes('CredentialRow') && readOnlyTikTokExpression.includes('waiting-for-app-selection'), 'TikTok helper must support its custom credential rows and explicit multi-app selection');
  assert(readOnlyTikTokExpression.endsWith('(["client key","client secret"],false)'), 'TikTok helper must support per-credential reveal and navigation latches');
  const whopPlan = capture.capturePlan('whop');
  assert(whopPlan && Object.keys(whopPlan.fields).join(',') === 'WHOP_CLIENT_ID', 'Whop capture plan must expose only its Postiz client ID');
  const whopExpression = capture.whopCaptureExpression([], { appName: 'Cortex Social Scheduler', redirectUrl: 'http://localhost:4300/integrations/social/whop' });
  assert(typeof new Function(`return ${whopExpression}`) === 'function', 'Whop helper expression is not valid JavaScript');
  assert(whopExpression.includes('forum:read') && whopExpression.includes('forum:post:create') && whopExpression.includes('company:basic:read'), 'Whop helper must configure Postiz’s required scopes');
  assert(whopExpression.includes('/integrations/social/whop') && whopExpression.includes('Cortex Social Scheduler') && !whopExpression.includes('Cortex Postiz Whop'), 'Whop helper must receive the fixed Postiz redirect URI and a Whop-safe app name');
  assert(whopExpression.includes('filling-redirect-url') && whopExpression.includes('save-whop-redirect'), 'Whop helper must commit its controlled redirect input before clicking Create once');
  assert(whopExpression.includes('waiting-for-identity-verification') && whopExpression.includes('verify your identity'), 'Whop helper must pause all interaction for the email identity challenge');
  assert(whopExpression.includes('visibleClientId') && whopExpression.includes('WHOP_CLIENT_ID: appId || visibleClientId'), 'Whop helper must capture the visible Client ID without waiting on onboarding panels');
  assert(capture.pageOriginAllowed('https://www.linkedin.com/developers/apps/123/auth', linkedInPlan), 'LinkedIn developer page should be allowed');
  assert(!capture.pageOriginAllowed('https://example.com/developers/apps/123/auth', linkedInPlan), 'untrusted capture origin was allowed');
  const sanitized = capture.sanitizeCapturedValues({
    LINKEDIN_CLIENT_ID: 'client-123',
    LINKEDIN_CLIENT_SECRET: 'secret-456',
    UNEXPECTED_SECRET: 'must-not-escape',
  }, linkedInPlan);
  assert(sanitized.LINKEDIN_CLIENT_ID === 'client-123', 'allowed captured value missing');
  assert(!('UNEXPECTED_SECRET' in sanitized), 'unexpected captured key escaped the provider plan');
  for (const unsupportedProvider of ['instagram-standalone', 'threads', 'reddit', 'pinterest', 'telegram', 'mastodon']) {
    assert(!capture.capturePlan(unsupportedProvider), `${unsupportedProvider} capture must be rejected`);
  }
  assert(!capture.capturePlan('unknown'), 'unknown capture provider should be rejected');
  const browserMainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'internal-browser-main.js'), 'utf8');
  const preloadSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf8');
  const sessionsAppSource = fs.readFileSync(path.join(process.cwd(), 'components', 'SessionsApp.tsx'), 'utf8');
  const appStorePanelSource = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'AppStorePanel.tsx'), 'utf8');
  const postizModalSource = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'modals', 'PostizConfigModal.tsx'), 'utf8');
  const postizConfigRouteSource = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'appstore', 'postiz-config', 'route.ts'), 'utf8');
  const postizRuntimeSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-runtime.ts'), 'utf8');
  const postizSeedSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-seed.ts'), 'utf8');
  const postizInstallerSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-installer.ts'), 'utf8');
  assert(browserMainSource.includes("webContents.send('internal-browser:postiz-capture-completed'"), 'native capture completion event missing');
  assert(browserMainSource.includes('metaPermissionAttempts'), 'native controller is missing the one-shot Meta permission latch');
  assert(browserMainSource.includes('xActionAttempts'), 'native controller is missing X navigation/reveal one-shot latches');
  assert(browserMainSource.includes('linkedinActionAttempts'), 'native controller is missing LinkedIn navigation/reveal one-shot latches');
  assert(browserMainSource.includes('youtubeActionAttempts'), 'native controller is missing YouTube navigation one-shot latches');
  assert(browserMainSource.includes('youtubeRedirectUrl'), 'native controller must pass the Postiz YouTube redirect URI into the fixed helper');
  assert(browserMainSource.includes('tiktokRevealAttempts') && browserMainSource.includes('tiktokNavigationStarted'), 'native controller is missing TikTok reveal/navigation one-shot latches');
  assert(preloadSource.includes('onPostizCaptureCompleted'), 'Postiz capture completion preload bridge missing');
  assert(sessionsAppSource.includes('setBrowserOpen(false)') && sessionsAppSource.includes('setPostizCaptureCompletion'), 'renderer does not return capture completion to Postiz config');
  assert(postizModalSource.includes('group.capture === true'), 'renderer must show Grab values only for explicitly supported provider groups');
  assert(postizModalSource.includes('postiz-config-group-actions') && postizModalSource.includes('postiz-provider-docs-link') && postizModalSource.includes('group.docsUrl || group.capture === true'), 'renderer must show verified provider guides in the aligned provider action column only');
  assert(postizModalSource.includes('POSTIZ_FIELD_GROUPS_BY_SETUP_PRIORITY') && postizModalSource.includes('priority: (group.capture === true ? 2 : 0) + (group.docsUrl ? 1 : 0)'), 'Postiz configuration must prioritize Grab values and Guide cards');
  assert(
    appStorePanelSource.includes("JSON.stringify({ action: 'start' })")
      && appStorePanelSource.includes('await onOpenInternalBrowser(data.openUrl)'),
    'Postiz Open does not request startup before navigation',
  );
  assert(postizModalSource.includes("JSON.stringify({ action: 'start' })") && postizModalSource.includes("busy === 'open' ? 'Starting…' : 'Open Postiz'"), 'Postiz configuration modal must ensure startup before opening');
  assert(postizModalSource.includes('postiz-config-sticky-error'), 'Postiz configuration errors must render in the sticky footer');
  assert(postizModalSource.includes("groupId === 'youtube' ? { youtubeRedirectUrl:") && postizModalSource.includes("groupId === 'whop' ? { whopRedirectUrl:"), 'renderer must supply fixed Postiz setup redirect URIs to the native flows');
  assert(browserMainSource.includes('whopActionAttempts') && browserMainSource.includes('whopRedirectUrl'), 'native controller is missing Whop setup action latches and redirect state');
  assert(browserMainSource.includes('Enter the 6-digit email code') && browserMainSource.includes("flow?.status === 'waiting-for-identity-verification'"), 'Whop identity-verification pause message is missing');
  assert(browserMainSource.includes('POSTIZ_AGENT_NAV_CSS') && browserMainSource.includes("a[href^=\"/agents/\"]") && browserMainSource.includes('insertCSS(POSTIZ_AGENT_NAV_CSS)'), 'embedded local Postiz must hide the Agent navigation entry without blocking routes');
  assert(postizConfigRouteSource.includes('export async function POST') && postizConfigRouteSource.includes('ensurePostizRunning'), 'Postiz config route is missing the startup action');
  assert(postizRuntimeSource.includes('restartPostizStack') && postizRuntimeSource.includes('waitForPostiz') && postizRuntimeSource.includes('__postizEnsureRunning'), 'Postiz runtime must start Compose, wait for readiness, and deduplicate callers');
  assert(postizSeedSource.includes("'/api/auth/register'") || postizSeedSource.includes('/api/auth/register'), 'Postiz admin seed must go through Postiz\'s own register endpoint, never a direct DB write');
  assert(!/psql|INSERT INTO/i.test(postizSeedSource), 'Postiz admin seed must not touch Postgres directly');
  assert(postizSeedSource.includes('already exists'), 'Postiz admin seed must treat an existing account as success so it stays idempotent');
  assert(postizSeedSource.includes('CORTEX_POSTIZ_ADMIN_EMAIL') && postizSeedSource.includes('CORTEX_POSTIZ_ADMIN_PASSWORD'), 'seeded admin credentials must be overridable by environment');
  assert(postizInstallerSource.includes('ensurePostizAdminSeeded') && postizRuntimeSource.includes('ensurePostizAdminSeeded'), 'both the install and Open paths must ensure the seeded admin exists');

  // Seeding only creates the account in Postgres. Postiz gates every route on
  // its `auth` cookie (apps/frontend/src/proxy.ts), so Open must also carry the
  // session into the embedded browser or it still lands on the sign-up screen.
  const postizSessionSourceEarly = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-session.ts'), 'utf8');
  assert(postizRuntimeSource.includes('ensurePostizBrowserSignedIn'), 'Open must sign the embedded browser in as the seeded admin');
  assert(postizSeedSource.includes('/api/auth/login') && postizSeedSource.includes('authCookieFrom'), 'the session token must come from Postiz\'s own login endpoint');
  assert(postizSessionSourceEarly.includes("'postiz-session-status'") && postizSessionSourceEarly.includes("'postiz-sign-in'"), 'browser sign-in must go through the internal-browser bridge');
  assert(browserMainSource.includes("case 'postiz-sign-in'") && browserMainSource.includes('POSTIZ_AUTH_COOKIE'), 'the internal browser must expose the Postiz sign-in action');
  assert(/if \(status\.signedIn\) return \{ ok: true, applied: false/.test(browserMainSource), 'an existing browser session must never be overwritten');

  // Uninstall must leave nothing signed in: the volumes go with `down -v`, the
  // generated secrets and stored API key are removed, and the embedded browser
  // loses the Postiz cookies it was still holding.
  const postizSessionSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-session.ts'), 'utf8');
  const browserMainHasSiteDataClear = browserMainSource.includes("case 'postiz-clear-site-data'")
    && browserMainSource.includes('POSTIZ_SESSION_COOKIES');
  assert(postizInstallerSource.includes('clearPostizLocalState') && postizInstallerSource.includes('POSTIZ_ENV_FILE'), 'uninstall must drop the generated postiz.env secrets');
  assert(postizInstallerSource.includes('clearApiKey: true'), 'uninstall must clear the stored Postiz API key');
  assert(postizInstallerSource.includes('clearPostizBrowserSession') && postizSessionSource.includes("'postiz-clear-site-data'"), 'uninstall must clear the embedded browser session');
  assert(!postizInstallerSource.includes('POSTIZ_LOCAL_ENV_FILE, { force: true }') && !/rmSync\(POSTIZ_LOCAL_ENV_FILE/.test(postizInstallerSource), 'uninstall must keep the user-owned postiz.local.env');
  assert(browserMainHasSiteDataClear, 'internal browser must expose the scoped Postiz site-data clear');
  assert(postizSessionSource.includes("cookies?.remove") === false, 'cookie removal belongs in the Electron main process, not the Next server');

  // 5d. Cross-platform shell. Postiz drives Docker through a generated script,
  // and Windows has neither bash nor lsof — so both dialects are asserted here
  // from whichever host runs the verifier.
  const shell = await import('../lib/postiz-shell');
  const TARGETS = ['posix', 'windows'] as const;

  // Uninstall means uninstall: both dialects must take the volumes with them.
  for (const target of TARGETS) {
    assert(
      /down -v --remove-orphans/.test(shell.postizUninstallScript(target)),
      `${target} uninstall must destroy the Postiz volumes`,
    );
  }

  const posixInstall = shell.postizInstallScript(4300, 'posix');
  const windowsInstall = shell.postizInstallScript(4300, 'windows');

  // Install/uninstall progress is computed by matching these markers in the log,
  // so a dialect that stops printing one silently flatlines the progress bar.
  for (const marker of [
    '[Cortex] Checking Docker',
    '[Cortex] Pulling Postiz images',
    '[Cortex] Starting Postiz stack',
    '[Cortex] Postiz stack started',
  ]) {
    assert(posixInstall.includes(marker) && windowsInstall.includes(marker), `install phase marker missing on one dialect: ${marker}`);
  }
  for (const marker of ['[Cortex] Stopping Postiz stack', '[Cortex] Postiz stack stopped']) {
    assert(
      TARGETS.every((target) => shell.postizUninstallScript(target).includes(marker)),
      `uninstall phase marker missing on one dialect: ${marker}`,
    );
  }

  // Every branch of postizDockerPreflightError() must be reachable on both.
  for (const target of TARGETS) {
    const probe = shell.postizDockerProbeScript(target);
    for (const marker of Object.values(shell.POSTIZ_DOCKER_PROBE)) {
      assert(probe.includes(marker), `${target} Docker probe cannot emit ${marker}`);
    }
  }

  // The Windows scripts must not reach for POSIX-only tooling, and must quote
  // with single quotes only — they cross Node's Windows argument escaping as a
  // single `-Command` string.
  for (const script of [
    windowsInstall,
    shell.postizUninstallScript('windows'),
    shell.postizRestartScript('windows'),
    shell.postizDockerProbeScript('windows'),
  ]) {
    assert(!/lsof|command -v|\/dev\/null/.test(script), 'Windows script depends on POSIX-only tooling');
    assert(!script.includes('"'), 'Windows script must quote with single quotes only');
  }

  // PowerShell has no `set -e`: each native step propagates its own exit code,
  // otherwise a failed pull would be recorded as a successful install.
  assert((windowsInstall.match(/if \(\$LASTEXITCODE -ne 0\) \{ exit \$LASTEXITCODE \}/g) || []).length === 2, 'Windows install must propagate the pull and up exit codes');
  assert(shell.postizRestartScript('windows').trimEnd().endsWith('exit $LASTEXITCODE'), 'Windows restart must propagate its exit code');
  assert(posixInstall.startsWith('set -o pipefail'), 'POSIX install lost its pipefail prologue');

  // Port preflight: lsof on POSIX, Get-NetTCPConnection on Windows.
  assert(posixInstall.includes('lsof -nP -iTCP:$PORT'), 'POSIX install lost its lsof port preflight');
  assert(windowsInstall.includes('Get-NetTCPConnection') && windowsInstall.includes('$postizPort = 4300'), 'Windows install lost its port preflight');

  // Both compose CLIs (v2 `docker compose`, v1 `docker-compose`) stay supported.
  for (const target of TARGETS) {
    const script = shell.postizInstallScript(4300, target);
    assert(/docker compose version/.test(script) && /docker-compose/.test(script), `${target} install dropped a compose CLI fallback`);
  }

  // Windows docker CLI PATH-staleness fallback: Docker Desktop's installer
  // updates PATH, but an already-running Cortex process keeps whatever PATH
  // it inherited at launch, so `Get-Command docker` alone would report a
  // freshly-installed Docker as missing until Cortex restarts. Every Windows
  // script that talks to Docker must try PATH first, then this well-known
  // location, before concluding Docker is actually absent.
  for (const [name, script] of [
    ['probe', shell.postizDockerProbeScript('windows')],
    ['install', windowsInstall],
    ['uninstall', shell.postizUninstallScript('windows')],
    ['restart', shell.postizRestartScript('windows')],
  ] as const) {
    assert(script.includes('Get-Command docker'), `Windows ${name} lost its PATH-based docker resolution`);
    assert(
      script.includes("Join-Path $env:ProgramFiles 'Docker\\Docker\\resources\\bin\\docker.exe'"),
      `Windows ${name} lost its docker CLI install-location fallback`,
    );
    // Every docker invocation must go through the resolved $docker variable —
    // a bare `docker ...` call would skip the fallback entirely.
    assert(!/(?<!\$)\bdocker info\b/.test(script) || script.includes('& $docker info'), `Windows ${name} calls docker info without the resolved $docker`);
    assert(!/(?<!\$)\bdocker compose version\b/.test(script) || script.includes('& $docker compose version'), `Windows ${name} calls docker compose without the resolved $docker`);
  }
  // The Homebrew/winget-era instinct to invoke a docker.exe (or brew) directly
  // by its full path for the CLI resolution itself, rather than a plain
  // `docker` name, is deliberate here — assert it only applies to the fallback
  // location, not the PATH attempt (which must stay a bare command name so a
  // customized install location on PATH still wins).
  assert(
    windowsInstall.includes("(Get-Command docker -ErrorAction SilentlyContinue).Source"),
    'Windows install must try a bare `docker` PATH lookup before falling back',
  );

  // Same fallback for the direct Node-side docker invocation (reading the
  // Postiz org API key) — mirrors the generated-PowerShell resolution above.
  const postizConfigSourceForFallbackCheck = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-config.ts'), 'utf8');
  assert(
    postizConfigSourceForFallbackCheck.includes('WINDOWS_DOCKER_CLI_FALLBACK') && postizConfigSourceForFallbackCheck.includes('ENOENT'),
    'lib/postiz-config.ts lost its docker CLI PATH-staleness fallback for postizOrgApiKey',
  );

  const windowsInvocation = shell.postizShellInvocation('probe', 'windows');
  assert(windowsInvocation.command === 'powershell.exe', 'Windows must run through powershell.exe');
  assert(windowsInvocation.args.join(' ') === '-NoProfile -NonInteractive -Command probe', 'unexpected PowerShell invocation');
  const posixInvocation = shell.postizShellInvocation('probe', 'posix');
  assert(posixInvocation.command === 'bash' && posixInvocation.args.join(' ') === '-lc probe', 'unexpected bash invocation');

  // Nothing in the Postiz path may hard-code bash again — every script,
  // including the Docker Desktop self-install below, is generated by
  // lib/postiz-shell.ts and dispatched through postizShellInvocation.
  const installerSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-installer.ts'), 'utf8');
  const configSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-config.ts'), 'utf8');
  for (const [name, source] of [['postiz-installer', installerSource], ['postiz-config', configSource]] as const) {
    assert(!/spawn(?:Sync)?\('bash'/.test(source), `${name} still spawns bash directly`);
    assert(/windowsHide: true/.test(source), `${name} must not flash a console window on Windows`);
    assert(source.includes('postizShellInvocation'), `${name} does not route through the platform shell`);
  }

  // 5e. Docker Desktop self-install: Homebrew on macOS only. Windows
  // deliberately has no auto-install path — winget's own installer under it
  // triggers a UAC-elevated child process this integration doesn't control
  // the framing of, so the Store card only opens docker.com there. What
  // Windows keeps is the ability to *launch* an already-installed, merely
  // stopped Docker Desktop (postizDockerLaunchScript) — that needs no
  // install and no elevation.
  const posixDockerInstall = shell.postizDockerInstallScript();
  assert(posixDockerInstall.includes('[Cortex] Checking Homebrew.'), 'POSIX Docker install lost its Homebrew check marker');
  for (const marker of ['[Cortex] Installing Docker Desktop', '[Cortex] Launching Docker Desktop', '[Cortex] Docker Desktop installed']) {
    assert(posixDockerInstall.includes(marker), `Docker install phase marker missing: ${marker}`);
  }
  // --no-binaries is what makes this installable without a password; regressing
  // it would reintroduce a sudo prompt with no TTY.
  assert(posixDockerInstall.includes('brew install --cask docker --no-binaries'), 'POSIX Docker install lost --no-binaries');
  assert(posixDockerInstall.includes('/Applications/Docker.app'), 'POSIX Docker install lost its on-disk verification');
  // postizDockerInstallScript/postizDockerProviderProbeScript must stay macOS-only
  // — no target parameter (with or without a default; Function.length only
  // counts parameters before the first default, so it would miss a defaulted
  // one being added back — assert on the source text instead).
  const shellSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'postiz-shell.ts'), 'utf8');
  assert(
    /export function postizDockerInstallScript\(\):/.test(shellSource),
    'postizDockerInstallScript must not accept any parameter — Windows has no auto-install path',
  );
  assert(
    /export function postizDockerProviderProbeScript\(\):/.test(shellSource),
    'postizDockerProviderProbeScript must not accept any parameter — Windows has no auto-install path',
  );

  const posixDockerLaunch = shell.postizDockerLaunchScript('posix');
  const windowsDockerLaunch = shell.postizDockerLaunchScript('windows');
  assert(posixDockerLaunch.includes('open -a Docker'), 'POSIX Docker launch lost its open -a Docker fallback');
  assert(windowsDockerLaunch.includes('Start-Process') && windowsDockerLaunch.includes('Docker Desktop.exe'), 'Windows Docker launch does not start Docker Desktop.exe');
  assert(!windowsDockerLaunch.includes('"'), 'Windows Docker launch script must quote with single quotes only');
  // Nothing in the launch script may reach for winget or an install flow.
  assert(!windowsDockerLaunch.includes('winget'), 'Windows Docker launch must not perform an install');

  const posixProviderProbe = shell.postizDockerProviderProbeScript();
  assert(posixProviderProbe.includes('command -v brew'), 'POSIX provider probe lost its brew check');
  assert(!posixProviderProbe.includes('winget'), 'the provider probe must not mention winget — Windows has no auto-install path');

  // Auto-install is macOS-only again; launching an already-installed Docker
  // Desktop stays supported on both platforms.
  assert(installer.isPostizDockerAutoInstallSupported() === (process.platform === 'darwin'), 'auto-install support must be macOS-only');
  assert(installer.isPostizDockerLaunchSupported() === (process.platform === 'darwin' || process.platform === 'win32'), 'launch support should follow darwin/win32');
  assert(typeof installer.dockerInstallFailureMessage === 'function', 'dockerInstallFailureMessage missing');
  assert(
    installer.dockerInstallFailureMessage(['[Cortex] Checking Homebrew.', '[Cortex] Homebrew could not install Docker Desktop.']) === 'Homebrew could not install Docker Desktop.',
    'failure message should surface the last non-phase [Cortex] guidance line',
  );
  // Nothing in the installer/renderer may reintroduce a winget code path.
  for (const [name, source] of [['postiz-installer', installerSource], ['SessionsApp', fs.readFileSync(path.join(process.cwd(), 'components', 'SessionsApp.tsx'), 'utf8')]] as const) {
    assert(!/winget/i.test(source), `${name} must not mention winget — Windows Docker install is download-only`);
  }

  // 6. The stdio→HTTP bridge proxies tools/list against a stub (offline).
  const selftest = spawnSync(process.execPath, [path.join(process.cwd(), 'scripts', 'postiz-mcp', 'selftest.mjs')], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert(selftest.status === 0, `postiz-mcp selftest failed:\n${selftest.stdout}\n${selftest.stderr}`);

  console.log('OK: postiz app-store add-on verified (catalog, config, capture allowlist, MCP gating, bridge).');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
