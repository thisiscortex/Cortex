// @ts-nocheck -- Bun's test globals are exercised by `bun test`; the app tsconfig intentionally omits Bun ambient types.
import { describe, expect, test } from 'bun:test';
import { normalizeSweetAdCollection, SweetDashboardError } from './client';
import { sweetInviteLink } from './invite-link';

describe('Sweet advertising settings normalization', () => {
  test('accepts the mobile Wallet Ads and Explorer Ads field sets', () => {
    expect(normalizeSweetAdCollection('wallet', [{
      description: 'Wallet promotion',
      logoUri: 'https://cdn.example/logo.png',
      redirectUrl: 'https://example.com/wallet',
    }])).toEqual([{
      description: 'Wallet promotion',
      logoUri: 'https://cdn.example/logo.png',
      redirectUrl: 'https://example.com/wallet',
    }]);
    expect(normalizeSweetAdCollection('explorer', [{
      name: 'Sweet community',
      type: 'Community',
      description: 'Explore Sweet',
      logoUri: '',
      redirectUrl: '',
    }])).toEqual([{
      name: 'Sweet community',
      type: 'Community',
      description: 'Explore Sweet',
      logoUri: '',
      redirectUrl: '',
    }]);
  });

  test('rejects caller-owned ids, insecure URLs, and missing required text', () => {
    for (const input of [
      [{ id: 'server-owned', description: 'Ad', logoUri: '', redirectUrl: '' }],
      [{ description: 'Ad', logoUri: 'http://example.com/logo.png', redirectUrl: '' }],
      [{ description: '', logoUri: '', redirectUrl: '' }],
    ]) {
      expect(() => normalizeSweetAdCollection('wallet', input)).toThrow(SweetDashboardError);
    }
  });

  test('caps each category at fifty ads', () => {
    const ads = Array.from({ length: 51 }, (_, index) => ({
      description: `Ad ${index}`,
      logoUri: '',
      redirectUrl: '',
    }));
    expect(() => normalizeSweetAdCollection('wallet', ads)).toThrow('at most 50');
  });
});

describe('Sweet invite link', () => {
  test('builds the share deeplink and encodes the referral code', () => {
    expect(sweetInviteLink('ABC123')).toBe('https://sweetwallet.app/share?referralCode=ABC123');
    expect(sweetInviteLink('a b&c')).toBe('https://sweetwallet.app/share?referralCode=a+b%26c');
  });
});
