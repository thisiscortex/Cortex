import fs from 'fs';
import { loadCompCrmConfig, compCrmModelId } from './config';
import {
  COMP_CRM_ENV_FILE,
  COMP_CRM_ROOT,
} from '@/lib/paths';

function envValue(value: string): string {
  return JSON.stringify(value);
}

export function compCrmRuntimeEnv(cortexOrigin: string): NodeJS.ProcessEnv {
  const config = loadCompCrmConfig();
  const databaseUrl = `postgresql://postgres:${encodeURIComponent(config.postgresPassword)}@127.0.0.1:${config.ports.postgres}/crm?schema=public`;
  return {
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_SECRET: config.betterAuthSecret,
    ALLOWED_SIGN_IN: config.allowedSignIn,
    GOOGLE_CLIENT_ID: config.googleClientId,
    GOOGLE_CLIENT_SECRET: config.googleClientSecret,
    MICROSOFT_CLIENT_ID: config.microsoftClientId,
    MICROSOFT_CLIENT_SECRET: config.microsoftClientSecret,
    MICROSOFT_TENANT_ID: config.microsoftTenantId,
    API_URL: `http://localhost:${config.ports.api}`,
    NEXT_PUBLIC_API_URL: `http://localhost:${config.ports.api}`,
    BETTER_AUTH_URL: `http://localhost:${config.ports.api}`,
    APP_URL: `http://localhost:${config.ports.app}`,
    AGENT_URL: `http://127.0.0.1:${config.ports.agent}`,
    AGENT_PORT: String(config.ports.agent),
    AGENT_BRIDGE_SECRET: config.agentBridgeSecret,
    CORTEX_BRIDGE_SECRET: config.cortexBridgeSecret,
    CORTEX_LLM_BASE_URL: `${cortexOrigin.replace(/\/$/, '')}/api/appstore/crm/llm/v1`,
    CORTEX_LLM_TOKEN: config.cortexLlmToken,
    CORTEX_LLM_MODEL_ID: compCrmModelId(config),
    CORTEX_LLM_CONTEXT_WINDOW: String(config.contextWindowTokens),
    NEXT_PUBLIC_CORTEX_MANAGED_MODEL: '1',
    CRM_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
  };
}

export function writeCompCrmManagedFiles(cortexOrigin: string): NodeJS.ProcessEnv {
  const config = loadCompCrmConfig();
  const runtimeEnv = compCrmRuntimeEnv(cortexOrigin);
  fs.mkdirSync(COMP_CRM_ROOT, { recursive: true, mode: 0o700 });
  const persistedKeys = [
    'DATABASE_URL', 'BETTER_AUTH_SECRET', 'ALLOWED_SIGN_IN',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
    'MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_TENANT_ID',
    'API_URL', 'NEXT_PUBLIC_API_URL', 'BETTER_AUTH_URL', 'APP_URL',
    'AGENT_URL', 'AGENT_PORT', 'AGENT_BRIDGE_SECRET',
    'CORTEX_BRIDGE_SECRET', 'CORTEX_LLM_BASE_URL', 'CORTEX_LLM_TOKEN',
    'CORTEX_LLM_MODEL_ID', 'CORTEX_LLM_CONTEXT_WINDOW',
    'NEXT_PUBLIC_CORTEX_MANAGED_MODEL',
    'CRM_TELEMETRY_DISABLED', 'DO_NOT_TRACK',
  ];
  const envLines = [
    '# Managed by Cortex. Contains credentials; never commit or share.',
    ...persistedKeys.map((key) => `${key}=${envValue(runtimeEnv[key] || '')}`),
    '',
  ];
  fs.writeFileSync(COMP_CRM_ENV_FILE, envLines.join('\n'), { mode: 0o600 });
  try { fs.chmodSync(COMP_CRM_ENV_FILE, 0o600); } catch {}

  return runtimeEnv;
}
