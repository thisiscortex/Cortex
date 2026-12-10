import { describe, expect, test } from 'bun:test'
import { Wallet } from 'ethers'
import {
  HLP_VAULT_ADDRESS,
  buildVaultTransferAction,
  createVaultTransferRequest,
  formatUsdMicros,
  hashL1Action,
  normalizeVaultCatalog,
  parseUsdMicros,
} from './hyperliquid'

describe('Hyperliquid origin vault catalog', () => {
  test('keeps open parent and normal vaults, excludes child/closed rows, and sorts by TVL', () => {
    const rows = normalizeVaultCatalog([
      catalogRow('User vault', '0x0000000000000000000000000000000000000001', '100', 'normal'),
      catalogRow('HLP aggregate', HLP_VAULT_ADDRESS, '1000', 'parent'),
      catalogRow('HLP child', '0x0000000000000000000000000000000000000002', '800', 'child'),
      catalogRow('Closed vault', '0x0000000000000000000000000000000000000003', '900', 'normal', true),
      { summary: { name: 'Invalid address', vaultAddress: 'nope', leader: 'nope', tvl: '500', relationship: { type: 'normal' } } },
    ])

    expect(rows.map((row) => row.name)).toEqual(['HLP aggregate', 'User vault'])
    expect(rows[0].isProtocol).toBe(true)
    expect(rows[1].isProtocol).toBe(false)
  })
})

describe('USDC amount parsing', () => {
  test('preserves exact six-decimal integer amounts without floating point', () => {
    expect(parseUsdMicros('12.345678')).toBe(12_345_678n)
    expect(formatUsdMicros(12_345_678n)).toBe('12.345678')
    expect(formatUsdMicros(parseUsdMicros('5.000000'))).toBe('5')
  })

  test.each(['', '0', '-1', '1e3', 'NaN', '1.0000001', '01', '  '])(
    'rejects invalid amount %s',
    (value) => expect(() => parseUsdMicros(value)).toThrow(),
  )

  test('enforces the Hyperliquid bridge minimum', () => {
    expect(() => parseUsdMicros('4.999999', { minimum: '5' })).toThrow('at least 5')
    expect(parseUsdMicros('5', { minimum: '5' })).toBe(5_000_000n)
  })
})

describe('Hyperliquid vault transfer signing', () => {
  const nonce = 1_700_000_000_123
  const action = buildVaultTransferAction(HLP_VAULT_ADDRESS, '12.345678', true)

  test('builds the exact current vaultTransfer action', () => {
    expect(action).toEqual({
      type: 'vaultTransfer',
      vaultAddress: HLP_VAULT_ADDRESS,
      isDeposit: true,
      usd: 12_345_678,
    })
  })

  test('matches the official Python SDK action-hash vector', () => {
    expect(hashL1Action(action, nonce)).toBe(
      '0xf1e71145547ace8d500f9a90c1e300bb60862dbea2ed85b077a62a8e77c049ae',
    )
  })

  test('matches the official Python SDK signature vector', async () => {
    const wallet = new Wallet(`0x${'11'.repeat(32)}`)
    const request = await createVaultTransferRequest(
      wallet,
      wallet.address,
      HLP_VAULT_ADDRESS,
      '12.345678',
      true,
      nonce,
    )
    expect(request).toEqual({
      action,
      nonce,
      signature: {
        r: '0xf7cc9306c051dd71aa6164680294ee73469d516c77ccf8c817d8033209404623',
        s: '0x30c60b85436a9901b4cf12a63c7cf072c763ce772b940a8548e2366f999fe12b',
        v: 28,
      },
    })
  })

  test('refuses to sign for a different owner', async () => {
    const wallet = Wallet.createRandom()
    await expect(createVaultTransferRequest(
      wallet,
      '0x0000000000000000000000000000000000000001',
      HLP_VAULT_ADDRESS,
      '1',
      true,
      nonce,
    )).rejects.toThrow('active wallet account changed')
  })
})

function catalogRow(name: string, vaultAddress: string, tvl: string, relationship: string, isClosed = false) {
  return {
    apr: .12,
    summary: {
      name,
      vaultAddress,
      leader: '0x0000000000000000000000000000000000000009',
      tvl,
      isClosed,
      relationship: { type: relationship },
      createTimeMillis: 1_700_000_000_000,
    },
  }
}
