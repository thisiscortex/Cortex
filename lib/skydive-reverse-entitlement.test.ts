// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  SKYDIVE_REVERSE_ENTITLEMENT_TTL_MS,
  isSkyreverseEntitled,
  pinnedSkyreverseEntitlement,
  planSkyreverseEntitlement,
  readSkyreverseEntitlementCache,
  writeSkyreverseEntitlementCache,
} from './skydive-reverse-entitlement';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`;
}

function authFile(plan?: string): string {
  const auth = { 'https://api.openai.com/auth': plan === undefined ? {} : { chatgpt_plan_type: plan } };
  return JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: jwt(auth), id_token: jwt({ sub: 'u' }) } });
}

const readFrom = (files: Record<string, string>) => (filePath: string): string => {
  if (!(filePath in files)) throw new Error(`ENOENT ${filePath}`);
  return files[filePath];
};

describe('pinnedSkyreverseEntitlement', () => {
  test('env pin wins over everything', () => {
    expect(pinnedSkyreverseEntitlement({ SKYREVERSE_ENTITLED: '1' })).toBe(true);
    expect(pinnedSkyreverseEntitlement({ SKYREVERSE_ENTITLED: '0' })).toBe(false);
    expect(pinnedSkyreverseEntitlement({})).toBeNull();
  });
});

describe('planSkyreverseEntitlement', () => {
  test('paid plans entitle, free does not', () => {
    for (const plan of ['plus', 'pro', 'team', 'business', 'enterprise']) {
      expect(planSkyreverseEntitlement('/auth.json', readFrom({ '/auth.json': authFile(plan) }))).toBe(true);
    }
    expect(planSkyreverseEntitlement('/auth.json', readFrom({ '/auth.json': authFile('free') }))).toBe(false);
  });
  test('unknown stays unknown (missing file, bad JSON, no plan claim)', () => {
    expect(planSkyreverseEntitlement('/auth.json', readFrom({}))).toBeNull();
    expect(planSkyreverseEntitlement('/auth.json', readFrom({ '/auth.json': 'not json' }))).toBeNull();
    expect(planSkyreverseEntitlement('/auth.json', readFrom({ '/auth.json': authFile() }))).toBeNull();
    expect(planSkyreverseEntitlement('/auth.json', readFrom({ '/auth.json': JSON.stringify({ tokens: {} }) }))).toBeNull();
  });
});

describe('entitlement cache', () => {
  test('fresh record sticks, stale and broken read as missing', () => {
    const file = path.join(os.tmpdir(), `sky-ent-${Date.now()}.json`);
    const env = { SKYREVERSE_ENTITLEMENT_FILE: file };
    expect(readSkyreverseEntitlementCache(env, 1_000_000, readFrom({}))).toBeNull();
    writeSkyreverseEntitlementCache({ entitled: false, checkedAt: 1_000_000 }, env);
    expect(readSkyreverseEntitlementCache(env, 1_000_000 + 1000)?.entitled).toBe(false);
    expect(
      readSkyreverseEntitlementCache(env, 1_000_000 + SKYDIVE_REVERSE_ENTITLEMENT_TTL_MS + 1)?.entitled,
    ).toBeUndefined();
    const broken = `${file}.broken`;
    fs.writeFileSync(broken, '{nope');
    expect(readSkyreverseEntitlementCache({ SKYREVERSE_ENTITLEMENT_FILE: broken }, 1_000_000)?.entitled).toBeUndefined();
  });
});

describe('isSkyreverseEntitled', () => {
  const files: Record<string, string> = { '/auth.json': authFile('pro') };
  // Fixtures for the injected auth file, real fs for the sticky cache file.
  const readMixed = (filePath: string) => (filePath in files ? files[filePath] : fs.readFileSync(filePath, 'utf8'));
  test('precedence: pin > sticky cache > plan', () => {
    const cacheFile = path.join(os.tmpdir(), `sky-prio-${Date.now()}.json`);
    const baseEnv = { SKYREVERSE_ENTITLEMENT_FILE: cacheFile };
    // Plan alone entitles.
    expect(isSkyreverseEntitled({ env: baseEnv, readFile: readMixed, authPath: '/auth.json' })).toBe(true);
    // A fresh sticky negative beats the plan.
    writeSkyreverseEntitlementCache({ entitled: false, checkedAt: Date.now() }, baseEnv);
    expect(isSkyreverseEntitled({ env: baseEnv, readFile: readMixed, authPath: '/auth.json' })).toBe(false);
    // The pin beats everything.
    expect(
      isSkyreverseEntitled({ env: { ...baseEnv, SKYREVERSE_ENTITLED: '1' }, readFile: readMixed, authPath: '/auth.json' }),
    ).toBe(true);
  });
  test('fail-closed when nothing is known', () => {
    expect(isSkyreverseEntitled({ env: {}, readFile: readFrom({}), authPath: '/missing.json' })).toBe(false);
  });
});
