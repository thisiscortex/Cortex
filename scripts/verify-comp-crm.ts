import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  applyAndVerifyCompCrmOverlay,
  isCompCrmBunVersionSupported,
  isManagedCompCrmPostgresDataDir,
  isManagedCompCrmRoot,
  readCompCrmOverlayManifest,
} from '@/lib/comp-crm/installer';
import {
  COMP_CRM_PURGE_CONFIRMATION,
  COMP_CRM_UPSTREAM_COMMIT,
  COMP_CRM_UPSTREAM_REPOSITORY,
  compCrmModelId,
  isTcpPortAvailable,
  parseCompCrmModelId,
} from '@/lib/comp-crm/config';
import {
  COMP_CRM_DEFAULT_MODEL,
  COMP_CRM_DEFAULT_MODEL_PROVIDER,
  resolveCompCrmInitialModelDraft,
} from '@/lib/comp-crm/model-defaults';
import {
  COMP_CRM_READ_TOOLS,
  COMP_CRM_MCP_TOOLS,
  COMP_CRM_SETUP_TOOLS,
  COMP_CRM_TOOLS,
  COMP_CRM_WRITE_TOOLS,
  mintCrmMcpTurnCapability,
  requireCrmMcpTurnCapability,
  revokeCrmMcpTurnCapability,
} from '@/lib/comp-crm/mcp';
import {
  openAiCompletionBody,
  openAiCompletionStream,
  parseCompCrmChatRequest,
  validateCompCrmLlmResult,
  validateCompCrmToolSchema,
} from '@/lib/comp-crm/llm';
import { acquireCompCrmLlmSlot, getCompCrmLlmGateStatus } from '@/lib/comp-crm/llm-gate';
import { validateCompCrmToolArguments } from '@/lib/comp-crm/tool-validation';
import { verifyCompCrmInstallation } from '@/lib/comp-crm/install-receipt';
import {
  CompCrmElectronLifecycleError,
  prepareCompCrmLifecycle,
} from '@/lib/comp-crm/electron-lifecycle';
import { COMP_CRM_OVERLAY_DIR, COMP_CRM_POSTGRES_ASSET_DIR } from '@/lib/paths';

const root = process.cwd();
const require = createRequire(import.meta.url);
const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-comp-crm-verify-'));
const source = path.join(temporaryRoot, 'source');
const providedSource = process.env.COMP_CRM_VERIFY_SOURCE?.trim();

async function listCrmMcpTools(installed: boolean): Promise<any[]> {
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'crm-mcp', 'server.mjs')], {
    env: {
      ...process.env,
      CORTEX_CRM_MCP_URL: 'http://127.0.0.1:9/api/appstore/crm/mcp',
      CORTEX_CRM_MCP_TOKEN: 'a'.repeat(64),
      CORTEX_CRM_MCP_SESSION: 'verify-session',
      CORTEX_CRM_MCP_TURN: 'verify-turn',
      CORTEX_CRM_INSTALLED: installed ? '1' : '0',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const result = await new Promise<any[]>((resolve, reject) => {
    let output = '';
    let errors = '';
    const timer = setTimeout(() => reject(new Error(`CRM MCP list timeout: ${errors}`)), 5_000);
    child.stderr.on('data', (chunk) => { errors += String(chunk); });
    child.stdout.on('data', (chunk) => {
      output += String(chunk);
      for (const line of output.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line);
          if (message.id === 2 && Array.isArray(message.result?.tools)) {
            clearTimeout(timer);
            resolve(message.result.tools);
          }
        } catch {}
      }
    });
    child.once('error', reject);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'crm-verifier', version: '1' } } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
  });
  child.kill('SIGTERM');
  return result;
}

try {
  const receiptRoot = path.join(temporaryRoot, 'receipt-fixture');
  const receiptSource = path.join(receiptRoot, 'source');
  const receiptManifest = path.join(receiptRoot, 'overlay-manifest.json');
  const receiptFile = path.join(receiptRoot, 'install-receipt.json');
  const receiptPostgres = path.join(receiptRoot, 'postgres-runtime');
  const overlayRelative = 'apps/api/src/cortex-fixture.ts';
  for (const marker of [
    'package.json', 'bun.lock',
    'apps/app/.next/BUILD_ID', 'apps/api/dist/main.js', 'apps/agent/.output/server/index.mjs',
  ]) {
    const target = path.join(receiptSource, marker);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{}\n');
  }
  const postgresMarker = path.join(receiptPostgres, 'node_modules/embedded-postgres/dist/index.js');
  fs.mkdirSync(path.dirname(postgresMarker), { recursive: true });
  fs.writeFileSync(postgresMarker, 'fixture\n');
  execFileSync('git', ['init', '--quiet'], { cwd: receiptSource });
  execFileSync('git', ['add', '.'], { cwd: receiptSource });
  execFileSync('git', ['-c', 'user.name=Cortex Verifier', '-c', 'user.email=verify@local.invalid', 'commit', '--quiet', '-m', 'fixture'], { cwd: receiptSource });
  const receiptCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: receiptSource, encoding: 'utf8' }).trim();
  const overlayTarget = path.join(receiptSource, overlayRelative);
  fs.mkdirSync(path.dirname(overlayTarget), { recursive: true });
  fs.writeFileSync(overlayTarget, 'export const fixture = true;\n');
  const overlayHash = createHash('sha256').update(fs.readFileSync(path.join(receiptSource, overlayRelative))).digest('hex');
  fs.mkdirSync(receiptRoot, { recursive: true });
  fs.writeFileSync(receiptManifest, JSON.stringify({
    version: 1, upstreamCommit: receiptCommit,
    files: [{ path: overlayRelative, baseSha256: null, overlaySha256: overlayHash }],
  }));
  const manifestHash = createHash('sha256').update(fs.readFileSync(receiptManifest)).digest('hex');
  fs.writeFileSync(receiptFile, JSON.stringify({
    version: 1, productId: 'fixture-crm', repository: 'fixture://crm', upstreamCommit: receiptCommit,
    overlayManifestSha256: manifestHash, overlayFiles: [{ path: overlayRelative, sha256: overlayHash }],
    installedAt: new Date().toISOString(),
  }));
  const receiptPaths = {
    receiptFile, overlayManifest: receiptManifest, sourceDir: receiptSource, postgresRuntimeDir: receiptPostgres,
    productId: 'fixture-crm', repository: 'fixture://crm', upstreamCommit: receiptCommit,
  };
  assert.equal(verifyCompCrmInstallation(receiptPaths).ok, true, 'valid install receipt fixture was rejected');
  fs.writeFileSync(path.join(receiptSource, overlayRelative), 'tampered\n');
  assert.match(verifyCompCrmInstallation(receiptPaths).reason, /drifted/, 'overlay source tampering was not detected from the receipt');

  execFileSync('git', ['-c', 'core.autocrlf=false', 'clone', '--quiet', providedSource || COMP_CRM_UPSTREAM_REPOSITORY, source], { stdio: 'inherit' });
  execFileSync('git', ['-C', source, 'config', 'core.autocrlf', 'false']);
  execFileSync('git', ['-C', source, 'checkout', '--quiet', '--detach', COMP_CRM_UPSTREAM_COMMIT]);
  const manifest = readCompCrmOverlayManifest();
  assert.equal(manifest.upstreamCommit, COMP_CRM_UPSTREAM_COMMIT);
  assert.ok(manifest.files.length >= 10, 'overlay should remain explicit and reviewable');
  applyAndVerifyCompCrmOverlay(source);

  const status = execFileSync('git', ['-C', source, 'status', '--short', '--untracked-files=all'], { encoding: 'utf8' });
  const changed = status.split(/\r?\n/).filter(Boolean).map((line) => line.slice(3).trim()).sort();
  assert.deepEqual(changed, manifest.files.map((entry) => entry.path).sort(), 'overlay diff must exactly match manifest');

  for (const entry of manifest.files) {
    assert.ok(fs.existsSync(path.join(source, entry.path)), `overlay output missing: ${entry.path}`);
    assert.ok(fs.existsSync(path.join(COMP_CRM_OVERLAY_DIR, entry.overlayPath || entry.path)), `bundled overlay input missing: ${entry.path}`);
  }
  const authSource = fs.readFileSync(path.join(source, 'packages/auth/src/auth.ts'), 'utf8');
  assert.match(authSource, /socialProviders\.google = \{[\s\S]{0,260}prompt: "select_account"/, 'Google OAuth must show an account chooser so the user can select the approved tester');
  for (const sandboxPath of [
    'apps/agent/agent/sandbox/sandbox.ts',
    'apps/agent/agent/subagents/agent_builder/sandbox/sandbox.ts',
    'apps/agent/agent/subagents/agent_runner/sandbox/sandbox.ts',
  ]) {
    const sandboxSource = fs.readFileSync(path.join(source, sandboxPath), 'utf8');
    assert.match(sandboxSource, /from "eve\/sandbox\/just-bash"/, `${sandboxPath} must use Eve's bundled JS sandbox`);
    assert.match(sandboxSource, /backend: justbash\(\)/, `${sandboxPath} must pin just-bash instead of host-dependent backend discovery`);
    assert.doesNotMatch(sandboxSource, /defaultBackend|microsandbox|docker/, `${sandboxPath} must not reintroduce a Docker or VM runtime dependency`);
  }
  const cortexRpc = fs.readFileSync(path.join(source, 'apps/api/src/cortex/cortex.service.ts'), 'utf8');
  assert.doesNotMatch(cortexRpc, /@crm\/db|\bdb\./, 'the Cortex RPC bridge must delegate through Nest services');
  assert.match(cortexRpc, /ensureServicePrincipal/, 'CRM mutations must retain Cortex Agent attribution');
  assert.doesNotMatch(cortexRpc, /contacts\.create\(contactCreateInput\.parse\(\{ \.\.\.args, ownerId \}\)\)/, 'Cortex Agent must not become the contact sales owner');
  assert.doesNotMatch(cortexRpc, /companies\.create\(companyCreateInput\.parse\(\{ \.\.\.args, ownerId \}\)\)/, 'Cortex Agent must not become the company sales owner');
  assert.match(cortexRpc, /resolveAgentDealOwner\(companyId, servicePrincipalId\)/, 'agent-created deals must resolve a human sales owner separately from attribution');
  assert.match(cortexRpc, /setManagedAgentModel/, 'model sync must delegate to SettingsService');

  const selection = { provider: 'codex' as const, model: 'gpt-5.6', reasoning: 'high' as const, contextWindowTokens: 200_000, cortexLlmToken: 'fixture-signing-secret' };
  const encoded = compCrmModelId(selection);
  assert.deepEqual(parseCompCrmModelId(encoded, selection.cortexLlmToken), {
    version: 1, provider: selection.provider, model: selection.model,
    reasoning: selection.reasoning, contextWindowTokens: selection.contextWindowTokens,
  }, 'managed model ids must authenticate and pin provider/model/reasoning/context');
  assert.equal(parseCompCrmModelId(encoded, 'wrong-secret'), null, 'managed model ids must reject an invalid Cortex signature');
  assert.equal(COMP_CRM_PURGE_CONFIRMATION, 'PURGE COMP AI CRM DATA');
  assert.equal(isCompCrmBunVersionSupported('1.3.11'), false);
  assert.equal(isCompCrmBunVersionSupported('1.3.12'), true);
  assert.equal(isCompCrmBunVersionSupported('2.0.0'), true);
  assert.equal(isManagedCompCrmRoot(), true);
  assert.equal(isManagedCompCrmRoot(path.join(os.tmpdir(), 'comp-crm')), false);
  assert.equal(isManagedCompCrmPostgresDataDir(), true);
  assert.equal(isManagedCompCrmPostgresDataDir(path.join(os.tmpdir(), 'postgres-data')), false);
  const postgresPackage = JSON.parse(fs.readFileSync(path.join(COMP_CRM_POSTGRES_ASSET_DIR, 'package.json'), 'utf8'));
  assert.equal(postgresPackage.dependencies['embedded-postgres'], '17.10.0-beta.17');
  assert.ok(fs.existsSync(path.join(COMP_CRM_POSTGRES_ASSET_DIR, 'bun.lock')), 'embedded Postgres must have a frozen lockfile');
  assert.equal(spawnSync('node', ['--check', path.join(COMP_CRM_POSTGRES_ASSET_DIR, 'server.mjs')]).status, 0);
  const crmOauthCapture = require(path.join(root, 'electron', 'crm-oauth-capture.js')) as {
    _scanCrmOauthConsoleForTest: (provider: string, attempts: string[], setup: { callbackUrl: string; autoCreate: boolean; knownValues?: Record<string, string> }) => { status: string; actionAttempted?: string };
    captureExpression: (provider: string, attemptsOrSetup?: string[] | { callbackUrl?: string }, setup?: { callbackUrl?: string; autoCreate?: boolean; credentialsReady?: boolean; knownValues?: Record<string, string> }) => string;
    capturePlan: (provider: string) => null | { openUrl: string; origins: string[]; fields: Record<string, string>; requiredFields: string[]; resourceName: string; autoCreateSummary: string[] };
    pageOriginAllowed: (url: string, plan: { origins: string[] }) => boolean;
    sanitizeCapturedValues: (value: unknown, plan: { fields: Record<string, string> }) => Record<string, string>;
  };
  const googleOauthPlan = crmOauthCapture.capturePlan('google');
  const microsoftOauthPlan = crmOauthCapture.capturePlan('microsoft');
  assert.ok(googleOauthPlan && microsoftOauthPlan, 'CRM OAuth capture must support Google and Microsoft');
  assert.deepEqual(googleOauthPlan.requiredFields, ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']);
  assert.deepEqual(microsoftOauthPlan.requiredFields, ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET']);
  assert.equal(googleOauthPlan.resourceName, 'Cortex Comp AI CRM');
  assert.equal(COMP_CRM_DEFAULT_MODEL_PROVIDER, 'codex');
  assert.equal(COMP_CRM_DEFAULT_MODEL, 'gpt-5.6-terra');
  assert.deepEqual(resolveCompCrmInitialModelDraft({
    modelConfigured: false, provider: 'claude', model: '', reasoning: 'medium',
  }, [{ value: 'gpt-5.6-terra', reasoningLevels: ['low', 'medium', 'high'], defaultReasoning: 'medium' }]), {
    provider: 'codex', model: 'gpt-5.6-terra', reasoning: 'medium',
  }, 'an unconfigured CRM modal must prefer Codex with GPT-5.6 Terra when it is live');
  assert.deepEqual(resolveCompCrmInitialModelDraft({
    modelConfigured: true, provider: 'grok', model: 'grok-4.5', reasoning: 'high',
  }, [{ value: 'gpt-5.6-terra', reasoningLevels: ['medium'] }]), {
    provider: 'grok', model: 'grok-4.5', reasoning: 'high',
  }, 'a saved CRM model selection must not be replaced by the default');
  assert.deepEqual(resolveCompCrmInitialModelDraft({
    modelConfigured: false, provider: 'claude', model: '', reasoning: 'medium',
  }, [{ value: 'gpt-5.6-luna', reasoningLevels: ['medium'] }]), {
    provider: 'codex', model: '', reasoning: 'medium',
  }, 'an unavailable Terra must remain unselected instead of silently choosing another model');
  const crmConfigRouteSource = fs.readFileSync(path.join(root, 'app/api/appstore/crm-config/route.ts'), 'utf8');
  const crmConfigSource = fs.readFileSync(path.join(root, 'lib/comp-crm/config.ts'), 'utf8');
  assert.match(crmConfigSource, /provider: COMP_CRM_DEFAULT_MODEL_PROVIDER/, 'new CRM config must default to the shared Codex provider');
  assert.match(crmConfigRouteSource, /view\.modelConfigured \? view\.provider : COMP_CRM_DEFAULT_MODEL_PROVIDER/, 'unconfigured CRM must fetch the default provider live catalog');
  assert.match(crmConfigRouteSource, /if \(model\) \{\s*const catalog = await getStrictAgentModelCatalog\(provider\)/, 'OAuth-only Save must skip live model catalog validation when model is blank');
  assert.doesNotMatch(crmConfigRouteSource, /!isCompCrmProvider\(provider\) \|\| !model/, 'OAuth-only Save must not require a live model');
  assert.match(crmConfigRouteSource, /error: runtimeStatus\.error \|\| 'Could not start Comp AI CRM\.'/,
    'failed CRM start must return its sanitized runtime blocker to the modal');
  assert.match(crmConfigRouteSource, /if \(result\.running\) await completeCompCrmLifecycle\(transaction\);\s*else await abortCompCrmLifecycle\(transaction\);/, 'restart must never complete the native lifecycle transaction for a 503/non-ready runtime');
  const sessionsAppOauthSource = fs.readFileSync(path.join(root, 'components/SessionsApp.tsx'), 'utf8');
  assert.match(sessionsAppOauthSource, /hideInternalBrowserForCredentialDraft[\s\S]*?setBounds\?\.\(\{[\s\S]*?visible: false/, 'OAuth completion must hide the native WebContentsView before showing the Save draft');
  assert.match(sessionsAppOauthSource, /crm\?\.onOauthSetupCompleted[\s\S]*?setCrmOauthCaptureCompletion/, 'CRM setup completion must arrive through the dedicated CRM desktop bridge');
  assert.match(googleOauthPlan.autoCreateSummary.join(' '), /Gmail API.*Google Calendar API/);
  assert.match(microsoftOauthPlan.autoCreateSummary.join(' '), /single-tenant.*six-month client secret.*without deleting/);
  assert.equal(crmOauthCapture.pageOriginAllowed('https://console.cloud.google.com/apis/credentials', googleOauthPlan), true);
  assert.equal(crmOauthCapture.pageOriginAllowed('https://console.cloud.google.com.evil.invalid/apis/credentials', googleOauthPlan), false);
  assert.equal(crmOauthCapture.pageOriginAllowed('https://entra.microsoft.com/#view/apps', microsoftOauthPlan), true);
  assert.equal(crmOauthCapture.pageOriginAllowed('https://portal.azure.com/#view/apps', microsoftOauthPlan), true);
  assert.equal(crmOauthCapture.pageOriginAllowed('https://entra.microsoft.com.evil.invalid/', microsoftOauthPlan), false);
  assert.deepEqual(crmOauthCapture.sanitizeCapturedValues({
    ALLOWED_SIGN_IN: 'Owner@Example.com',
    GOOGLE_CLIENT_ID: '123456789012-cortex_client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'GOCSPX-cortexSecret_123456789',
    MICROSOFT_CLIENT_SECRET: 'must-not-cross-provider-plan',
    arbitrary: 'blocked',
  }, googleOauthPlan), {
    ALLOWED_SIGN_IN: 'owner@example.com',
    GOOGLE_CLIENT_ID: '123456789012-cortex_client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'GOCSPX-cortexSecret_123456789',
  }, 'Google capture must return only validated CRM allowlist fields');
  assert.deepEqual(crmOauthCapture.sanitizeCapturedValues({
    ALLOWED_SIGN_IN: 'owner@example.com',
    MICROSOFT_CLIENT_ID: '123e4567-e89b-42d3-a456-426614174000',
    MICROSOFT_CLIENT_SECRET: 'opaque~microsoft~secret~value',
    MICROSOFT_TENANT_ID: '123e4567-e89b-42d3-a456-426614174001',
  }, microsoftOauthPlan), {
    ALLOWED_SIGN_IN: 'owner@example.com',
    MICROSOFT_CLIENT_ID: '123e4567-e89b-42d3-a456-426614174000',
    MICROSOFT_CLIENT_SECRET: 'opaque~microsoft~secret~value',
    MICROSOFT_TENANT_ID: '123e4567-e89b-42d3-a456-426614174001',
  });
  assert.equal(crmOauthCapture.sanitizeCapturedValues({ MICROSOFT_CLIENT_SECRET: '********' }, microsoftOauthPlan).MICROSOFT_CLIENT_SECRET, undefined);
  assert.match(crmOauthCapture.captureExpression('google', { callbackUrl: 'http://localhost:4401/api/auth/callback/google' }), /localhost:4401/);
  const googleAutoCreateExpression = crmOauthCapture.captureExpression('google', ['google-open-project-create'], {
    callbackUrl: 'http://localhost:4401/api/auth/callback/google', autoCreate: true,
  });
  assert.doesNotThrow(() => new Function(`return ${googleAutoCreateExpression}`), 'Google auto-create expression must compile');
  assert.match(googleAutoCreateExpression, /gmail\.googleapis\.com/);
  assert.match(googleAutoCreateExpression, /calendar-json\.googleapis\.com/);
  assert.match(googleAutoCreateExpression, /google-create-project/);
  assert.match(googleAutoCreateExpression, /google-create-oauth-client/);
  assert.match(googleAutoCreateExpression, /retryableClick\(["']google-create-oauth-client["'][\s\S]*?, 2\)/, 'Google OAuth client Create must have a bounded two-attempt retry');
  assert.match(googleAutoCreateExpression, /exactNamedClientRows/, 'Google client reuse must inspect the exact-named containing row, not only link text');
  assert.match(googleAutoCreateExpression, /part\.toLowerCase\(\) === clientName\.toLowerCase\(\)/, 'Google client reuse must require an exact client-name field');
  assert.match(googleAutoCreateExpression, /clientName = personalGoogle \? ["']Cortex Google Cloud MCP["'] : productName/, 'the personal Google setup must use a separate client name');
  assert.match(googleAutoCreateExpression, /authClientsListPage/, 'Google client reuse must recognize the current Google Auth Platform clients route');
  assert.match(googleAutoCreateExpression, /projectUrl\(["']\/auth\/clients["']\)/, 'Google client discovery must open the current Auth Platform clients list before considering creation');
  assert.match(googleAutoCreateExpression, /exactNamedClientRows\.length > 1 \|\| exactNamedClientLinks\.length > 1/, 'duplicate exact-named clients must pause instead of choosing or creating');
  assert.match(googleAutoCreateExpression, /waiting-for-google-oauth-client-choice/, 'ambiguous existing Google clients must expose a stable pause state');
  assert.match(googleAutoCreateExpression, /google-client-list-settle:/, 'Google client creation must wait for the asynchronous current client list to settle');
  assert.match(googleAutoCreateExpression, /checking-google-oauth-client-list/, 'Google client-list settle scans must expose a stable non-mutating status');
  assert.match(googleAutoCreateExpression, /retryableClick\(["']google-add-callback-field["']/, 'Google callback Add URI must tolerate a dropped first synthetic click');
  assert.match(googleAutoCreateExpression, /\^authorized redirect uris\?\$\/i/, 'Google callback discovery must identify the exact redirect heading');
  assert.match(googleAutoCreateExpression, /DOCUMENT_POSITION_FOLLOWING/, 'Google callback discovery must select Add URI after the redirect heading when the heading is a sibling');
  assert.match(googleAutoCreateExpression, /application type\/i\.test\(contextFor\(element\)\)/, 'Google client type picker must be discovered from its parent form context');
  assert.match(googleAutoCreateExpression, /authorized redirect uri\/i\.test\(clean\(section\?\.innerText/, 'Google callback Add URI button must be scoped to the redirect section, not JavaScript origins');
  assert.match(googleAutoCreateExpression, /\.cfc-outline-focus-indicator/, 'Google callback discovery must recognize the live console section wrapper');
  assert.doesNotMatch(googleAutoCreateExpression, /callbackReady\s*=\s*pageText\(\)\.includes\(callbackUrl\)/, 'the Cortex overlay text must never satisfy the callback form post-condition');
  assert.match(googleAutoCreateExpression, /google-filter-project-list/, 'project reuse must filter the official list by the exact CRM name before creation');
  assert.match(googleAutoCreateExpression, /field\.toLowerCase\(\) === productName\.toLowerCase\(\)/, 'project reuse must require one exact project-name field instead of a substring row match');
  assert.match(googleAutoCreateExpression, /productName = personalGoogle \? ["']Cortex Google Cloud["'] : ["']Cortex Comp AI CRM["']/, 'project reuse must stay scoped to the selected setup profile');
  assert.match(googleAutoCreateExpression, /exactProjectNameRendered/, 'selected fixed-prefix project identity must be backed by an exact rendered project label');
  assert.doesNotMatch(googleAutoCreateExpression, /selectedNamedProject\s*=\s*selectedProjectCandidate\s*&&\s*pageText\(\)\.includes/, 'selected project identity must not use a page-wide substring');
  assert.match(googleAutoCreateExpression, /google-project-list-settle:/, 'project creation must wait for the exact-name filtered list to settle');
  assert.match(googleAutoCreateExpression, /waiting-for-google-project-filter/, 'project creation must fail closed when the official exact-name filter is unavailable');
  assert.match(googleAutoCreateExpression, /google-open-consent-setup/);
  assert.match(googleAutoCreateExpression, /google-consent-app-next/);
  assert.match(googleAutoCreateExpression, /return tagName !== ["']a["'] && isPickerControl/, 'support-email automation must not click Google help links');
  assert.match(googleAutoCreateExpression, /\.cfc-select-trigger/, 'support-email automation must click the real CFC trigger instead of only focusing its host');
  assert.match(googleAutoCreateExpression, /\.cfc-select-trigger \.cfc-select-value/, 'CFC selectors must dispatch through the same visible child that a real pointer click targets');
  assert.match(googleAutoCreateExpression, /retryableClick\(["']google-open-support-email["']/, 'a non-mutating support picker may retry when Google only focuses the first synthetic click');
  assert.match(googleAutoCreateExpression, /textFor\(supportPicker\)\.toLowerCase\(\)\.includes\(email\)/, 'support email must be committed in the combobox before Next');
  assert.match(googleAutoCreateExpression, /google-consent-\$\{selectedAudience\}/, 'audience retries must remain scoped to the selected Internal or External control');
  assert.match(googleAutoCreateExpression, /Selecting Internal access/);
  assert.match(googleAutoCreateExpression, /Selecting External testing/, 'Google auto-create must support External testing when Internal is unavailable');
  const internalAudienceIndex = googleAutoCreateExpression.indexOf('internal = enabledAudience("internal")');
  const externalAudienceIndex = googleAutoCreateExpression.indexOf('external = enabledAudience("external")');
  const preferredAudienceIndex = googleAutoCreateExpression.indexOf('selectedAudience = internal ? "internal" : external ? "external"');
  assert.ok(internalAudienceIndex >= 0 && internalAudienceIndex < externalAudienceIndex && externalAudienceIndex < preferredAudienceIndex, 'Google audience policy must prefer enabled Internal before External');
  assert.match(googleAutoCreateExpression, /input\[type=\\?"radio\\?"\]/, 'Google audience automation must discover native radio inputs');
  assert.match(googleAutoCreateExpression, /aria-disabled/, 'Google audience automation must reject a disabled Internal choice');
  assert.match(googleAutoCreateExpression, /tagName === ["']mat-radio-button["']/, 'Google audience automation must recognize Material radio hosts whose native inputs are visually hidden');
  assert.match(googleAutoCreateExpression, /mat-radio-button\.mat-mdc-radio-checked/, 'Audience Next must require a checked Google control, not merely an attempted click');
  assert.doesNotMatch(googleAutoCreateExpression, /audienceSelected\s*=\s*attempted\.has/, 'an attempted audience click must never be treated as a committed selection');
  assert.match(googleAutoCreateExpression, /waiting-for-google-consent-audience-policy/, 'Google auto-create must pause when neither audience is enabled');
  assert.match(googleAutoCreateExpression, /projectUrl\(["']\/auth\/audience["']\)/, 'Google auto-create must verify the persisted audience before accepting credentials');
  assert.match(googleAutoCreateExpression, /google-test-user-ready:\$\{email\}/, 'External testing readiness must be pinned to the exact ALLOWED_SIGN_IN email');
  assert.match(googleAutoCreateExpression, /testUsersRegion/, 'Google Test user verification must be scoped to the official Test users section');
  assert.match(googleAutoCreateExpression, /exactTesterRows/, 'Google Test user verification must recognize the exact email in the official table row even when the heading card excludes the table body');
  assert.match(googleAutoCreateExpression, /officialPageText/, 'Google Test user fallback must read ordered official text independently from the Cortex helper overlay');
  assert.match(googleAutoCreateExpression, /closest\?\.\(`#\$\{overlayId\}`\)/, 'official Google text parsing must exclude every Cortex helper-overlay text node');
  assert.match(googleAutoCreateExpression, /testUsersStart \+ 6000/, 'Google Test user text fallback must remain bounded to the Test users section');
  assert.match(googleAutoCreateExpression, /google-test-user-list-settle:/, 'Google Test user automation must let the asynchronous official table settle before opening Add users');
  assert.match(googleAutoCreateExpression, /checking-google-test-users/, 'Google Test-user settle scans must expose a stable non-mutating status');
  assert.match(googleAutoCreateExpression, /match\[0\]\.toLowerCase\(\) === email/, 'Google Test user verification must require the exact normalized email');
  assert.match(googleAutoCreateExpression, /google-commit-test-user:/, 'Google Test user chips must be committed with a bounded retry');
  assert.match(googleAutoCreateExpression, /retryableClick\(["']google-save-test-user["'][\s\S]*?, 2\)/, 'Google Test user Save must have a bounded two-attempt retry');
  assert.match(googleAutoCreateExpression, /it never publishes the OAuth app/i, 'External testing automation must explicitly retain testing mode');
  assert.match(googleAutoCreateExpression, /"personalGoogle":false/, 'CRM setup must never opt into the personal Google publishing flow');
  assert.match(googleAutoCreateExpression, /if \(personalGoogle\) \{\s*const publishingStatus/, 'publishing controls are restricted to the separate personal Google flow');
  assert.match(googleAutoCreateExpression, /clientId && secret && !autoCreate/, 'automatic setup must not complete from credentials before audience access is verified');
  assert.match(googleAutoCreateExpression, /clientId && secret \|\| credentialsReady/, 'automatic setup must resume after the process retained credentials without reinjecting a secret into the page');
  assert.match(googleAutoCreateExpression, /google-consent-contact-next/);
  assert.match(googleAutoCreateExpression, /text field for emails/i, 'Google contact automation must recognize the Material chip input used by the live console');
  assert.match(googleAutoCreateExpression, /google-commit-contact-email:/, 'Google contact email must be committed with a bounded retry before Next');
  assert.match(googleAutoCreateExpression, /pressEnter\(contactEmail\)/, 'Google contact chip input must receive Enter after its value is filled');
  assert.match(googleAutoCreateExpression, /contactCommitted && contactNext/, 'Google contact Next must require a committed chip, not only input text');
  assert.match(googleAutoCreateExpression, /google-consent-finish/);
  assert.match(googleAutoCreateExpression, /tagName === ["']mat-checkbox["']/, 'Google policy automation must recognize the live Material checkbox host');
  assert.match(googleAutoCreateExpression, /retryableClick\(["']google-consent-agreement["']/, 'confirmed Google auto-create must retry the reversible acknowledgement until Google reports checked');
  assert.match(googleAutoCreateExpression, /agreementChecked \|\| personalGoogle && !agreement\) && finish/, 'CRM consent Create must require a checked policy control');
  assert.match(googleAutoCreateExpression, /retryableClick\(["']google-consent-finish["'][\s\S]*?, 2\)/, 'consent Create may retry twice while the same enabled form remains visible');
  assert.match(googleAutoCreateExpression, /retryableNavigate\(["']google-open-credentials["']/, 'the wizard must be able to return to Credentials after consent used the same route earlier');
  assert.match(googleAutoCreateExpression, /retryableNavigate\(`google-open-oauth-create:/, 'opening the non-mutating OAuth form must survive a pre-consent visit to the same URL');
  assert.match(googleAutoCreateExpression, /google-open-project-create/, 'one-shot action attempts must cross the native/page boundary');
  const runGoogleAutoCreateDomStep = (
    href: string,
    inputs: Array<{ label: string; value: string }>,
    bodyText: string,
    attempts: string[] = [],
    documentTitle = '',
    audienceTestUser = '',
  ) => {
    let clickCount = 0;
    let navigatedUrl = '';
    class FakeInput {
      _value: string;
      ownerDocument: any;
      parentElement = { innerText: '', parentElement: { innerText: '' } };
      constructor(public label: string, value: string) { this._value = value; }
      get value() { return this._value; }
      set value(value: string) { this._value = value; }
      getBoundingClientRect() { return { width: 300, height: 40 }; }
      getAttribute(name: string) { return name === 'aria-label' ? this.label : '' ; }
      closest() { return null; }
      dispatchEvent() { return true; }
    }
    const ownerDocument: any = { defaultView: { getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) } };
    const inputElements = inputs.map((input) => Object.assign(new FakeInput(input.label, input.value), { ownerDocument }));
    const createButton: any = {
      innerText: 'Create',
      textContent: 'Create',
      ownerDocument,
      parentElement: { innerText: 'Create' },
      disabled: false,
      getBoundingClientRect: () => ({ width: 90, height: 40 }),
      getAttribute: () => '',
      scrollIntoView() {},
      focus() {},
      click() { clickCount += 1; },
    };
    const overlay: any = { replaceChildren() {}, append() {} };
    const audienceRegion: any = { innerText: 'Test users', textContent: 'Test users' };
    const audienceHeading: any = {
      innerText: 'Test users',
      textContent: 'Test users',
      ownerDocument,
      parentElement: audienceRegion,
      getBoundingClientRect: () => ({ width: 180, height: 32 }),
      getAttribute: () => '',
      closest: () => audienceRegion,
    };
    const audienceUserRow: any = {
      innerText: audienceTestUser,
      textContent: audienceTestUser,
      ownerDocument,
      getBoundingClientRect: () => ({ width: 420, height: 42 }),
      getAttribute: () => '',
    };
    const fakeDocument: any = {
      title: documentTitle,
      body: { innerText: bodyText },
      documentElement: { appendChild() {} },
      getElementById: () => overlay,
      createElement: () => ({ style: {}, append() {} }),
      querySelectorAll: (selector: string) => {
        if (selector === 'iframe') return [];
        if (selector === 'input, textarea') return inputElements;
        if (selector.startsWith('button, a,')) return [createButton];
        if (audienceTestUser && selector.startsWith('h1, h2, h3, h4, h5, h6, [role="heading"]')) return [audienceHeading];
        if (audienceTestUser && selector.startsWith('tr, [role="row"]')) return [audienceUserRow];
        return [];
      },
    };
    const previous = {
      document: (globalThis as any).document,
      window: (globalThis as any).window,
      HTMLInputElement: (globalThis as any).HTMLInputElement,
      HTMLTextAreaElement: (globalThis as any).HTMLTextAreaElement,
      Event: (globalThis as any).Event,
    };
    (globalThis as any).document = fakeDocument;
    (globalThis as any).window = {
      location: { href, assign(target: string) { navigatedUrl = target; } },
      getComputedStyle: ownerDocument.defaultView.getComputedStyle,
      setTimeout(callback: () => void) { callback(); return 1; },
    };
    (globalThis as any).HTMLInputElement = FakeInput;
    (globalThis as any).HTMLTextAreaElement = class extends FakeInput {};
    (globalThis as any).Event = class { constructor(public type: string, public options: unknown) {} };
    try {
      const result = crmOauthCapture._scanCrmOauthConsoleForTest('google', attempts, {
        callbackUrl: 'http://localhost:4401/api/auth/callback/google',
        autoCreate: true,
        knownValues: audienceTestUser ? { ALLOWED_SIGN_IN: audienceTestUser } : undefined,
      });
      return { result, clickCount, navigatedUrl };
    } finally {
      Object.assign(globalThis as any, previous);
    }
  };
  const projectCreateStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/projectcreate',
    [{ label: 'Project name', value: 'Cortex Comp AI CRM' }, { label: 'Organization', value: 'No organization' }],
    'New Project Project ID: cortex-comp-ai-crm No organization Create',
  );
  assert.equal(projectCreateStep.result.actionAttempted, 'google-create-project:cortex-comp-ai-crm', 'auto-create must submit and pin the Google Project ID exposed by the filled form');
  assert.equal(projectCreateStep.clickCount, 1, 'a duplicate innerText/textContent label must still produce one synchronous click');
  const unrelatedSelectedProjectStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/apis/credentials?project=unrelated-existing-project',
    [],
    'APIs and Services Credentials',
    ['google-open-project-list'],
  );
  assert.equal(unrelatedSelectedProjectStep.result.status, 'waiting-for-google-project-list');
  assert.equal(unrelatedSelectedProjectStep.result.actionAttempted, undefined, 'a slow console navigation must never pin the account\'s unrelated selected project');
  const reservedNavigationTokenStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/apis/credentials?project=organization',
    [],
    'APIs and Services Credentials',
    ['google-open-project-list', 'google-project-resolved:organization'],
  );
  assert.equal(reservedNavigationTokenStep.result.status, 'waiting-for-google-project-list', 'Resource Manager navigation tokens must not pass as CRM project IDs');
  assert.equal(reservedNavigationTokenStep.navigatedUrl, '');
  const loadingExactProjectStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/auth/overview/create?project=cortex-comp-ai-crm-505209',
    [],
    'Loading Google Auth Platform',
  );
  assert.equal(loadingExactProjectStep.result.status, 'waiting-for-google-project-identity', 'a fixed-prefix page must settle its exact rendered name before navigation');
  assert.equal(loadingExactProjectStep.navigatedUrl, '');
  const selectedExactNamedProjectStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/apis/credentials?project=cortex-comp-ai-crm-505209',
    [],
    'APIs and Services Cortex Comp AI CRM Credentials',
    [],
    'Credentials – Cortex Comp AI CRM – Google Cloud console',
  );
  assert.equal(selectedExactNamedProjectStep.result.actionAttempted, 'google-project-resolved:cortex-comp-ai-crm-505209');
  assert.equal(selectedExactNamedProjectStep.navigatedUrl, '', 'verified selected identity must be latched before further navigation');
  const resumedExactNamedProjectStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/auth/overview/create',
    [],
    'Loading Google Auth Platform',
    ['google-project-resolved:cortex-comp-ai-crm-505209'],
  );
  assert.equal(resumedExactNamedProjectStep.result.actionAttempted, 'google-gmail-api-open');
  assert.match(resumedExactNamedProjectStep.navigatedUrl, /project=cortex-comp-ai-crm-505209/);
  const createdProjectPinStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/apis/credentials?project=unrelated-existing-project',
    [],
    'APIs and Services Credentials',
    ['google-create-project:cortex-comp-ai-crm'],
  );
  assert.equal(createdProjectPinStep.result.actionAttempted, 'google-gmail-api-open');
  assert.match(createdProjectPinStep.navigatedUrl, /project=cortex-comp-ai-crm/, 'post-create navigation must use the Project ID captured before submit');
  assert.doesNotMatch(createdProjectPinStep.navigatedUrl, /unrelated-existing-project/);
  const oauthClientCreateStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/auth/clients/create?project=cortex-comp-ai-crm',
    [
      { label: 'Name', value: 'Cortex Comp AI CRM' },
      { label: 'Authorized redirect URI', value: 'http://localhost:4401/api/auth/callback/google' },
    ],
    'Create OAuth client Web application Create',
    ['google-project-resolved:cortex-comp-ai-crm', 'google-gmail-api-ready', 'google-calendar-api-ready', 'google-internal-audience-ready'],
  );
  assert.equal(oauthClientCreateStep.result.actionAttempted, 'google-create-oauth-client:1', 'an already-filled callback input must advance to bounded OAuth client creation');
  assert.equal(oauthClientCreateStep.clickCount, 1);
  const externalTesterStep = runGoogleAutoCreateDomStep(
    'https://console.cloud.google.com/auth/audience?project=cortex-comp-ai-crm',
    [],
    'Google Auth Platform Audience Test users owner@example.com',
    ['google-project-resolved:cortex-comp-ai-crm', 'google-gmail-api-ready', 'google-calendar-api-ready', 'google-consent-external:1'],
    'Audience – Cortex Comp AI CRM – Google Cloud console',
    'owner@example.com',
  );
  assert.equal(externalTesterStep.result.actionAttempted, 'google-test-user-ready:owner@example.com', 'External testing must verify the exact ALLOWED_SIGN_IN inside the Test users region');
  assert.equal(externalTesterStep.clickCount, 0, 'an already-listed Google Test user must not trigger another write');
  const microsoftCaptureExpression = crmOauthCapture.captureExpression('microsoft', { callbackUrl: 'http://localhost:4401/api/auth/callback/microsoft' });
  assert.doesNotThrow(() => new Function(`return ${microsoftCaptureExpression}`), 'Microsoft browser capture expression must compile');
  assert.match(microsoftCaptureExpression, /candidates\.size === 1/, 'Microsoft capture must reject ambiguous secret candidates');
  assert.doesNotMatch(
    microsoftCaptureExpression,
    /nearLabel\(\['client secret value', 'secret value', 'value'\]/,
    'Microsoft capture must never accept an unlabeled generic Value cell',
  );
  const microsoftAutoCreateExpression = crmOauthCapture.captureExpression('microsoft', [], {
    callbackUrl: 'http://localhost:4401/api/auth/callback/microsoft', autoCreate: true,
  });
  assert.doesNotThrow(() => new Function(`return ${microsoftAutoCreateExpression}`), 'Microsoft auto-create expression must compile');
  assert.match(microsoftAutoCreateExpression, /microsoft-register-app/);
  assert.match(microsoftAutoCreateExpression, /microsoft-save-callback/);
  assert.match(microsoftAutoCreateExpression, /six-month/);
  assert.throws(() => crmOauthCapture.captureExpression('other'), /Unsupported CRM OAuth provider/);
  const occupied = net.createServer();
  let listenerAllowed = true;
  await new Promise<void>((resolve, reject) => {
    occupied.once('error', reject);
    occupied.listen({ host: '127.0.0.1', port: 0 }, resolve);
  }).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'EPERM') listenerAllowed = false;
    else throw cause;
  });
  if (listenerAllowed) {
    const occupiedAddress = occupied.address();
    assert.ok(occupiedAddress && typeof occupiedAddress === 'object');
    assert.equal(await isTcpPortAvailable(occupiedAddress.port), false, 'preflight must detect an occupied port');
    await new Promise<void>((resolve) => occupied.close(() => resolve()));
    assert.equal(await isTcpPortAvailable(occupiedAddress.port), true, 'released ports must become available');
  }

  const request = parseCompCrmChatRequest(JSON.stringify({
    model: encoded,
    messages: [
      { role: 'system', content: 'Use CRM tools carefully.' },
      { role: 'user', content: 'Find Acme.' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'search_records', arguments: '{"query":"Acme"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: '{"hits":[]}' },
    ],
    tools: [{ type: 'function', function: {
      name: 'search_records',
      parameters: {
        type: 'object', additionalProperties: false, required: ['query'],
        properties: { query: { type: 'string', minLength: 2, maxLength: 200 } },
      },
    } }],
    stream: true,
  }));
  assert.equal(request.stream, true);
  assert.equal(request.tools.length, 1);
  assert.deepEqual(request.messages[2]?.toolCalls?.[0]?.arguments, { query: 'Acme' });
  assert.throws(() => validateCompCrmToolSchema({ type: 'object', properties: { value: { $ref: '#/$defs/value' } } }), /unsupported JSON Schema keyword/);
  assert.throws(() => validateCompCrmToolSchema({ type: 'object', properties: { value: { type: 'string', pattern: '(a+)+$' } } }), /unsafe or too complex/);
  assert.throws(() => validateCompCrmToolSchema({ type: 'string' }), /root type must include object/);
  assert.deepEqual(validateCompCrmToolSchema({
    type: 'object', additionalProperties: false, minProperties: 1,
    properties: { at: { type: 'string', format: 'date-time' } }, required: ['at'],
  }), {
    type: 'object', additionalProperties: false, minProperties: 1,
    properties: { at: { type: 'string', format: 'date-time' } }, required: ['at'],
  });
  assert.throws(() => parseCompCrmChatRequest(JSON.stringify({
    model: encoded,
    messages: [{ role: 'tool', tool_call_id: 'missing', content: '{}' }],
  })), /unmatched or duplicate tool result/);
  assert.throws(() => validateCompCrmLlmResult({
    type: 'tool_calls', toolCalls: [{ name: 'search_records', argumentsJson: '{}' }],
  }, request.tools), /do not match the schema/);
  const gateOne = await acquireCompCrmLlmSlot(new AbortController().signal);
  const gateTwo = await acquireCompCrmLlmSlot(new AbortController().signal);
  const queuedController = new AbortController();
  const queued = acquireCompCrmLlmSlot(queuedController.signal);
  assert.deepEqual(getCompCrmLlmGateStatus(), { active: 2, queued: 1, capacity: 2, queueLimit: 16 });
  gateOne();
  const gateThree = await queued;
  gateTwo();
  gateThree();
  assert.deepEqual(getCompCrmLlmGateStatus(), { active: 0, queued: 0, capacity: 2, queueLimit: 16 });
  const cancelGateOne = await acquireCompCrmLlmSlot(new AbortController().signal);
  const cancelGateTwo = await acquireCompCrmLlmSlot(new AbortController().signal);
  const cancelController = new AbortController();
  const cancelledQueue = acquireCompCrmLlmSlot(cancelController.signal);
  cancelController.abort();
  await assert.rejects(cancelledQueue, /cancelled/);
  cancelGateOne(); cancelGateTwo();
  assert.equal(getCompCrmLlmGateStatus().queued, 0, 'cancelled CRM LLM queue entry leaked');
  const textCompletion = openAiCompletionBody(request, { type: 'text', text: 'Done' }, 'chatcmpl_verify');
  assert.equal(textCompletion.choices[0]?.finish_reason, 'stop');
  assert.equal((textCompletion.choices[0]?.message as any)?.content, 'Done');
  const toolCompletion = openAiCompletionBody(request, {
    type: 'tool_calls',
    toolCalls: [
      { id: 'call_a', name: 'search_records', arguments: { query: 'Acme' } },
      { id: 'call_b', name: 'search_records', arguments: { query: 'Beta' } },
    ],
  }, 'chatcmpl_verify_tools');
  assert.equal(toolCompletion.choices[0]?.finish_reason, 'tool_calls');
  assert.equal((toolCompletion.choices[0]?.message as any)?.tool_calls.length, 2);
  const streamed = await new Response(openAiCompletionStream(request, { type: 'text', text: 'Streamed' }, 'chatcmpl_verify_stream')).text();
  assert.match(streamed, /"object":"chat\.completion\.chunk"/);
  assert.match(streamed, /data: \[DONE\]/);
  assert.throws(() => parseCompCrmChatRequest(JSON.stringify({ model: encoded, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: 'x' }] }] })), /text content only/);
  assert.throws(() => parseCompCrmChatRequest(JSON.stringify({ model: encoded, messages: [{ role: 'assistant', content: null, tool_calls: [{ id: 'bad', type: 'function', function: { name: 'search_records', arguments: '{' } }] }] })), /invalid JSON arguments/);
  assert.throws(() => parseCompCrmChatRequest(JSON.stringify({
    model: encoded,
    messages: [{ role: 'assistant', content: null, tool_calls: Array.from({ length: 9 }, (_, index) => ({ id: `call_${index}`, type: 'function', function: { name: 'search_records', arguments: '{}' } })) }],
  })), /1-8 function calls/);
  assert.equal(COMP_CRM_TOOLS.length, 16);
  assert.equal(new Set(COMP_CRM_TOOLS).size, COMP_CRM_TOOLS.length);
  assert.equal(COMP_CRM_READ_TOOLS.length, 5);
  assert.equal(COMP_CRM_WRITE_TOOLS.length, 11);
  assert.ok(!COMP_CRM_TOOLS.some((tool) => /delete|purge|bulk|mailbox|calendar|settings|enrich/.test(tool)));
  assert.deepEqual(validateCompCrmToolArguments('create_deal', {
    name: 'Acme renewal', companyId: 'company_1', stage: 'QUALIFIED_TO_BUY', amountCents: 25_000, currency: 'USD',
  }), { name: 'Acme renewal', companyId: 'company_1', stage: 'QUALIFIED_TO_BUY', amountCents: 25_000, currency: 'USD' });
  assert.throws(() => validateCompCrmToolArguments('update_contact', { id: 'contact_1', data: { ownerId: 'agent' } }), /unknown field "ownerId"/);
  assert.throws(() => validateCompCrmToolArguments('update_company', { id: 'company_1', data: {} }), /at least one allowed change/);
  assert.throws(() => validateCompCrmToolArguments('update_deal', { id: 'deal_1', data: { fields: {} } }), /unknown field "fields"/);
  assert.throws(() => validateCompCrmToolArguments('set_deal_stage', { id: 'deal_1', stage: 'NOT_A_STAGE' }), /supported deal stage/);
  assert.throws(() => validateCompCrmToolArguments('list_activities', { companyId: 'company_1', dealId: 'deal_1' }), /exactly one/);
  assert.throws(() => validateCompCrmToolArguments('create_activity', { type: 'TASK', dealId: 'deal_1' }), /requires a subject/);
  assert.throws(() => validateCompCrmToolArguments('create_activity', { type: 'NOTE', body: 'orphan' }), /at least one/);

  const capability = mintCrmMcpTurnCapability({ sessionId: 'verify-session', turnId: 'verify-turn', origin: 'http://127.0.0.1:3210' });
  assert.equal(requireCrmMcpTurnCapability({ token: capability.token, sessionId: 'verify-session', turnId: 'verify-turn' }).origin, 'http://127.0.0.1:3210');
  assert.throws(() => requireCrmMcpTurnCapability({ token: capability.token, sessionId: 'wrong', turnId: 'verify-turn' }), /invalid or expired/);
  revokeCrmMcpTurnCapability(capability.token);
  assert.throws(() => requireCrmMcpTurnCapability({ token: capability.token, sessionId: 'verify-session', turnId: 'verify-turn' }), /invalid or expired/);

  for (const file of [
    'lib/engines/claude.ts', 'lib/engines/local.ts',
    'lib/antigravity-cli-runner.ts', 'lib/grok-cli-runner.ts', 'lib/kimi-cli-runner.ts',
  ]) {
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /crmMcpSpawnSpec/, `${file} must attach CRM MCP`);
  }
  const sharedHarnessSource = fs.readFileSync(path.join(root, 'lib/codex-harness-capabilities.ts'), 'utf8');
  assert.match(sharedHarnessSource, /crm: crmMcpSpawnSpec\(input\.crm, lease\?\.scoped\.crm\)/,
    'the shared Codex/Meta harness must attach CRM only from the host capability');
  for (const [file, provider] of [
    ['lib/engines/codex.ts', 'codex'],
    ['lib/engines/meta.ts', 'meta'],
  ]) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /codexHarnessCapabilities/, `${file} must attach the shared CRM-capable harness`);
    assert.match(source, new RegExp(`provider: '${provider}'`), `${file} must bind the correct harness provider`);
  }
  const antigravitySource = fs.readFileSync(path.join(root, 'lib/antigravity-cli-runner.ts'), 'utf8');
  const grokSource = fs.readFileSync(path.join(root, 'lib/grok-cli-runner.ts'), 'utf8');
  assert.match(antigravitySource, /const release = await acquireAntigravityMcpConfig\(\)/, 'concurrent Antigravity turns must serialize temporary MCP config ownership');
  assert.match(antigravitySource, /if \(previous\) restoreMcpConfigFile\(previous\);[\s\S]*?finally\s*{\s*release\(\)/, 'Antigravity must restore its exact prior MCP config before releasing the queue');
  assert.match(grokSource, /const previousQueue = mcpConfigHost\.__cortexGrokMcpConfigQueue/, 'concurrent Grok turns must serialize temporary MCP config ownership across route bundles');
  assert.match(grokSource, /finally\s*{\s*try\s*{\s*if \(previous\) restoreConfigFile\(previous\);\s*}\s*finally\s*{\s*release\(\)/, 'Grok must restore its exact prior MCP config before releasing the queue');
  for (const file of ['app/api/session/new/route.ts', 'app/api/session/[slug]/[sessionId]/route.ts', 'lib/voice/codex-realtime-session.ts']) {
    const sourceText = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(sourceText, /mintCrmMcpTurnCapability/, `${file} must mint a turn-bound CRM capability`);
    assert.match(sourceText, /finally[\s\S]{0,5000}revokeCrmMcpTurnCapability/, `${file} must revoke CRM capability at the terminal turn boundary`);
  }
  const runtimeSource = fs.readFileSync(path.join(root, 'lib/comp-crm/runtime.ts'), 'utf8');
  assert.match(runtimeSource, /COMP_CRM_POSTGRES_RUNTIME_DIR, COMP_CRM_POSTGRES_DATA_DIR/, 'native Postgres listener ownership must include its managed data-directory cwd');
  assert.match(runtimeSource, /if \(entries\.length === 0\)[\s\S]{0,180}return;[\s\S]{0,240}mkdirSync\(COMP_CRM_RUNTIME_DIR/, 'empty PID writes must not recreate the managed root after purge');
  assert.match(runtimeSource, /process\.once\('exit', cleanup\)/, 'Cortex exit must own CRM cleanup');
  assert.match(runtimeSource, /ensureCompCrmPostgres/, 'runtime must start Cortex-managed native Postgres');
  assert.doesNotMatch(runtimeSource, /docker|compose/i, 'CRM runtime must not depend on Docker');
  assert.match(runtimeSource, /COMP_CRM_PID_FILE/, 'runtime must persist managed service PIDs for crash recovery');
  assert.match(runtimeSource, /isManagedProcess\(pid\)/, 'runtime must verify process ownership before signalling recovered PIDs');
  assert.match(runtimeSource, /occupied by an unmanaged process/, 'native Postgres must reject an unrelated listener instead of sending it credentials');
  assert.match(runtimeSource, /await cleanupManagedProcesses\(\)/, 'failed CRM startup must clean partial services');
  assert.match(runtimeSource, /waitForManagedPortsToClose\(ports, candidates, 5_000\)/, 'CRM restart must wait for TERM to release every managed port');
  assert.match(runtimeSource, /waitForManagedPortsToClose\(ports, candidates, 2_000\)/, 'CRM restart must re-check ports after the bounded KILL fallback');
  assert.match(runtimeSource, /if \(!await cleanupManagedProcesses\(\)\)/, 'CRM must not spawn a replacement generation while an old managed port is still live');
  assert.match(runtimeSource, /cwd\.startsWith\(`\$\{managedRoot\}\$\{path\.sep\}`\)/, 'runtime ownership must remain scoped to managed CRM roots');
  assert.match(runtimeSource, /isCurrentGeneration && current\.state !== 'stopped'/, 'stale child exits must not poison a replacement runtime');
  const installerSource = fs.readFileSync(path.join(root, 'lib/comp-crm/installer.ts'), 'utf8');
  assert.match(installerSource, /isManagedCompCrmPostgresDataDir/, 'purge must verify native Postgres data ownership');
  assert.match(installerSource, /recoverCompCrmInstallState\(\)/, 'installer must recover interrupted staging and backup directories');
  assert.match(installerSource, /Verified existing pinned CRM install; skipping clone and build/, 'deactivated verified installs must reactivate without cloning or rebuilding');
  assert.match(installerSource, /waitForCompCrmOperation/, 'native lifecycle barriers must be able to await the real terminal background operation');
  assert.match(installerSource, /entry\.outputSha256 \|\| entry\.overlaySha256/, 'install receipt must record output hashes rather than patch-file hashes');
  const configSource = fs.readFileSync(path.join(root, 'lib/comp-crm/config.ts'), 'utf8');
  assert.match(configSource, /COMP_CRM_CONFIG_BACKUP_FILE/, 'CRM secrets must retain an owner-only recovery copy');
  assert.match(configSource, /preserveCorruptConfig/, 'corrupt CRM configuration must be preserved rather than silently rotating secrets');
  assert.doesNotMatch(installerSource, /docker|compose/i, 'CRM installer must not depend on Docker');
  assert.match(fs.readFileSync(path.join(root, 'app/api/appstore/install/route.ts'), 'utf8'), /requestBody\.confirmation !== COMP_CRM_PURGE_CONFIRMATION/, 'the route must reject an inexact purge phrase synchronously');
  const installRouteSource = fs.readFileSync(path.join(root, 'app/api/appstore/install/route.ts'), 'utf8');
  assert.match(installRouteSource, /waitForCompCrmOperation\(\)\.then/, 'install/deactivate/purge must hold the Electron barrier beyond the starter response');
  assert.match(installRouteSource, /status\.state === 'success'.*completeCompCrmLifecycle/s, 'only a successful terminal CRM operation may complete its native lifecycle transaction');
  const mcpRoute = fs.readFileSync(path.join(root, 'app/api/appstore/crm/mcp/route.ts'), 'utf8');
  assert.match(mcpRoute, /source: 'provider-mcp'/, 'CRM writes must use provider-MCP approvals');
  assert.match(mcpRoute, /if \(isCompCrmWriteTool\(body\.tool\)\)/, 'read tools must bypass the write approval branch');
  assert.ok(mcpRoute.indexOf('validateCompCrmToolArguments(body.tool, body.arguments)') < mcpRoute.indexOf('if (isCompCrmWriteTool(body.tool))'), 'CRM arguments must be validated before requesting write approval');
  assert.match(mcpRoute, /testCompCrmModel\(request\.signal\)/, 'onboarding MCP must expose the real saved-model readiness probe');
  assert.match(configSource, /modelTestedModelId === compCrmModelId\(config\)/, 'model readiness must be pinned to the exact saved selection');
  const internalBrowserSource = fs.readFileSync(path.join(root, 'electron/internal-browser-main.js'), 'utf8');
  const crmWindowSource = fs.readFileSync(path.join(root, 'electron/comp-crm-main.js'), 'utf8');
  const internalBrowserRoute = fs.readFileSync(path.join(root, 'app/api/internal-browser/route.ts'), 'utf8');
  const internalBrowserActions = fs.readFileSync(path.join(root, 'lib/internal-browser-actions.ts'), 'utf8');
  const preloadSource = fs.readFileSync(path.join(root, 'electron/preload.js'), 'utf8');
  const compCrmModalSource = fs.readFileSync(path.join(root, 'components/appstore/modals/CompCrmConfigModal.tsx'), 'utf8');
  const electronMainSource = fs.readFileSync(path.join(root, 'electron/main.js'), 'utf8');
  const electronDevSource = fs.readFileSync(path.join(root, 'scripts/electron-dev.js'), 'utf8');
  const lifecycleSource = fs.readFileSync(path.join(root, 'lib/comp-crm/electron-lifecycle.ts'), 'utf8');
  assert.match(crmWindowSource, /credentialsReady: flow\.plan\.requiredFields\.every/, 'dedicated CRM setup may pass only credential readiness, not retained secrets, back to the page state machine');
  assert.doesNotMatch(crmWindowSource, /knownValues:\s*\{[\s\S]{0,300}GOOGLE_CLIENT_SECRET/, 'dedicated CRM setup must never reinject the retained Google secret into the provider page');
  assert.match(crmWindowSource, /partition: PRODUCT_PARTITION/, 'CRM product content must use its dedicated persistent partition');
  assert.match(crmWindowSource, /partition: SETUP_PARTITION/, 'CRM provider-console setup must use a separate persistent partition');
  assert.match(crmWindowSource, /webPreferences:[\s\S]{0,300}nodeIntegration: false[\s\S]{0,300}sandbox: true/, 'CRM windows must remain sandboxed without Node');
  assert.doesNotMatch(crmWindowSource, /webPreferences:[\s\S]{0,220}preload:/, 'CRM content/setup windows must receive no preload');
  assert.match(crmWindowSource, /mode === 'auto-create' && input\.confirmed !== true/, 'external provider writes must require an explicit renderer confirmation');
  assert.match(crmWindowSource, /flow\.actionAttempts = \[\.\.\.new Set/, 'CRM provider automation must retain one-shot actions across console SPA rerenders');
  assert.match(crmWindowSource, /setupFlow\.values = \{\}/, 'CRM setup credentials must have explicit transient cleanup');
  assert.match(crmWindowSource, /LIFECYCLE_TOKEN_HEADER/, 'CRM window mutations must use the private Electron lifecycle barrier');
  assert.match(crmWindowSource, /timingSafeEqual/, 'the CRM lifecycle token must use constant-time comparison');
  assert.match(crmWindowSource, /scheduleLifecycleRecovery\(lifecycleTransaction\)/, 'orphaned lifecycle barriers must schedule bounded evidence-based recovery');
  assert.match(crmWindowSource, /body\.startedAt >= transaction\.preparedAt/, 'installer recovery must reject stale terminal evidence');
  assert.match(electronMainSource, /ELECTRON_COMP_CRM_HOST_URL: process\.env\.ELECTRON_COMP_CRM_HOST_URL/, 'packaged Next must inherit the CRM lifecycle URL');
  assert.match(electronMainSource, /ELECTRON_COMP_CRM_HOST_TOKEN: process\.env\.ELECTRON_COMP_CRM_HOST_TOKEN/, 'packaged Next must inherit the CRM lifecycle token');
  assert.match(electronMainSource, /ELECTRON_COMP_CRM_DESKTOP: '1'/, 'packaged Next must fail closed when the desktop lifecycle bridge is missing');
  assert.match(electronDevSource, /ELECTRON_COMP_CRM_HOST_TOKEN: randomBytes\(32\)\.toString\('hex'\)/, 'development must share a 256-bit CRM lifecycle token before Next starts');
  assert.match(electronDevSource, /ELECTRON_COMP_CRM_DESKTOP: '1'/, 'development Next must fail closed when its desktop lifecycle bridge is missing');
  assert.match(electronDevSource, /baseEnv\.ELECTRON_COMP_CRM_HOST_URL = `http:\/\/\$\{HOST\}:\$\{crmLifecyclePort\}`/, 'development must share its allocated CRM lifecycle URL with both children');
  assert.match(lifecycleSource, /!url && !token && !desktop/, 'web-only Next may no-op lifecycle only when it is not a desktop child');
  assert.doesNotMatch(internalBrowserSource, /capture-crm-oauth|crmOauthCaptureFlow/, 'Internal Browser must no longer own CRM OAuth setup');
  assert.doesNotMatch(internalBrowserRoute, /capture-crm-oauth/, 'the Next browser route must not retain a CRM browser action');
  assert.doesNotMatch(internalBrowserActions, /'capture-crm-oauth'/, 'CRM credential capture must not remain in the browser action manifest');
  assert.match(preloadSource, /comp-crm:oauth-completed/, 'preload must expose only the fixed dedicated CRM completion event');
  assert.match(preloadSource, /ipcRenderer\.invoke\('comp-crm:open'\)/, 'preload must expose no-input dedicated CRM Open');
  assert.match(compCrmModalSource, /Captured values stay in this draft until you review and save them/, 'renderer must disclose review-before-save behavior');
  assert.match(compCrmModalSource, /const saveTestAndOpen = async/, 'CRM modal Open must own a visible save, test, and start pipeline');
  assert.match(compCrmModalSource, /Save, test & open/, 'CRM modal must label the work performed before opening');
  assert.match(compCrmModalSource, /className="callbot-config-footer"[\s\S]*?role="alert"/, 'CRM start blockers must remain visible in the fixed modal footer');
  assert.match(compCrmModalSource, /setError\(cause instanceof Error \? cause\.message : 'Could not open Comp AI CRM\.'\)/, 'CRM modal must surface start blockers above the modal instead of only on the hidden Store card');
  assert.match(compCrmModalSource, /crm\?\.startOauthSetup/, 'CRM configuration must call the fixed dedicated setup bridge');
  assert.doesNotMatch(compCrmModalSource, /action: 'capture-crm-oauth'/, 'CRM configuration must not route setup through Internal Browser');
  assert.match(compCrmModalSource, /Review Google changes/, 'Google project creation must have an action-time review boundary');
  assert.match(compCrmModalSource, /Review Microsoft changes/, 'Microsoft app registration must have an action-time review boundary');
  assert.match(compCrmModalSource, /mode,\s*confirmed: mode === 'auto-create'/, 'renderer must distinguish auto-create from read-only existing credential capture');
  assert.equal(spawnSync('node', ['--check', path.join(root, 'electron', 'crm-oauth-capture.js')]).status, 0);
  assert.equal(spawnSync('node', ['--check', path.join(root, 'electron', 'comp-crm-main.js')]).status, 0);
  assert.equal(spawnSync('node', ['--check', path.join(root, 'electron', 'internal-browser-main.js')]).status, 0);
  assert.equal(spawnSync('node', ['--check', path.join(root, 'electron', 'preload.js')]).status, 0);
  const sidecarCheck = spawnSync('node', ['--check', path.join(root, 'scripts', 'crm-mcp', 'server.mjs')], { encoding: 'utf8' });
  assert.equal(sidecarCheck.status, 0, sidecarCheck.stderr);
  const priorDesktop = process.env.ELECTRON_COMP_CRM_DESKTOP;
  const priorLifecycleUrl = process.env.ELECTRON_COMP_CRM_HOST_URL;
  const priorLifecycleToken = process.env.ELECTRON_COMP_CRM_HOST_TOKEN;
  process.env.ELECTRON_COMP_CRM_DESKTOP = '1';
  delete process.env.ELECTRON_COMP_CRM_HOST_URL;
  delete process.env.ELECTRON_COMP_CRM_HOST_TOKEN;
  await assert.rejects(
    () => prepareCompCrmLifecycle('stop'),
    (error) => error instanceof CompCrmElectronLifecycleError && error.code === 'comp_crm_lifecycle_invalid',
    'a desktop child must not mutate CRM when the lifecycle listener failed to start',
  );
  if (priorDesktop === undefined) delete process.env.ELECTRON_COMP_CRM_DESKTOP;
  else process.env.ELECTRON_COMP_CRM_DESKTOP = priorDesktop;
  if (priorLifecycleUrl === undefined) delete process.env.ELECTRON_COMP_CRM_HOST_URL;
  else process.env.ELECTRON_COMP_CRM_HOST_URL = priorLifecycleUrl;
  if (priorLifecycleToken === undefined) delete process.env.ELECTRON_COMP_CRM_HOST_TOKEN;
  else process.env.ELECTRON_COMP_CRM_HOST_TOKEN = priorLifecycleToken;
  const setupTools = await listCrmMcpTools(false);
  assert.deepEqual(setupTools.map((tool) => tool.name).sort(), [...COMP_CRM_SETUP_TOOLS].sort());
  const listedTools = await listCrmMcpTools(true);
  assert.deepEqual(listedTools.map((tool) => tool.name).sort(), [...COMP_CRM_MCP_TOOLS].sort());
  for (const tool of [...setupTools, ...listedTools]) {
    assert.equal(tool.inputSchema?.type, 'object', `${tool.name} must accept an object`);
    assert.equal(tool.inputSchema?.additionalProperties, false, `${tool.name} must reject unknown top-level fields`);
    assert.ok(Array.isArray(tool.inputSchema?.required), `${tool.name} must declare required fields`);
    assert.ok(tool.inputSchema.required.every((name: string) => name in tool.inputSchema.properties), `${tool.name} required fields must exist`);
  }
  for (const name of ['update_contact', 'update_company', 'update_deal']) {
    const schema = listedTools.find((tool) => tool.name === name)?.inputSchema?.properties?.data;
    assert.equal(schema?.additionalProperties, false, `${name} nested data must reject unknown fields`);
    assert.equal(schema?.minProperties, 1, `${name} nested data must require at least one change`);
    assert.ok(!('ownerId' in (schema?.properties || {})) && !('fields' in (schema?.properties || {})), `${name} must not expose owner/custom-field mutation`);
  }

  if (process.argv.includes('--build')) {
    const env = {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:45432/crm?schema=public',
      BETTER_AUTH_SECRET: 'cortex-comp-crm-verification-secret-0000000000000000',
      ALLOWED_SIGN_IN: 'verification.invalid',
      API_URL: 'http://localhost:4401',
      APP_URL: 'http://localhost:4400',
      AGENT_URL: 'http://127.0.0.1:4402',
      AGENT_PORT: '4402',
      CORTEX_LLM_BASE_URL: 'http://127.0.0.1:3000/api/appstore/crm/llm/v1',
      CORTEX_LLM_TOKEN: 'verification-token',
      CORTEX_LLM_MODEL_ID: encoded,
      CORTEX_LLM_CONTEXT_WINDOW: '200000',
      NEXT_PUBLIC_CORTEX_MANAGED_MODEL: '1',
      CRM_TELEMETRY_DISABLED: '1',
      DO_NOT_TRACK: '1',
    };
    execFileSync('bun', ['install', '--frozen-lockfile'], { cwd: source, env, stdio: 'inherit' });
    execFileSync('bun', ['run', 'check-types'], { cwd: source, env, stdio: 'inherit' });
    execFileSync('bun', ['run', 'build'], { cwd: source, env, stdio: 'inherit' });
  }

  console.log(`Comp AI CRM verification passed (${manifest.files.length} overlay outputs, ${COMP_CRM_TOOLS.length} record tools, ${COMP_CRM_SETUP_TOOLS.length} setup tools).`);
} finally {
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
}
