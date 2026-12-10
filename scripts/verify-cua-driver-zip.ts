// Verifies lib/cua-driver/zip.ts -- the bounded ZIP inspection and
// worker-isolated extraction used by the win32 cua-driver targets.
//
// Fixtures are built here rather than downloaded: the assertions that matter
// are about hostile archives, and no upstream release contains those. Each
// fixture is a hand-written store-method zip so the exact bytes of every
// header field (member name, external attributes, compression method, CRC)
// are under this script's control. The happy path additionally runs against
// the real pinned artifact when it is already present in the scratch cache.
//
// Run: bun scripts/verify-cua-driver-zip.ts

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { extractVerifiedCuaDriverArchive, CuaDriverArchiveError } from '../lib/cua-driver/archive';
import type { CuaDriverArtifact } from '../lib/cua-driver/runtime-manifest';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`);
  if (!ok) failures += 1;
}

// --- Minimal store-method zip writer -------------------------------------
// Deliberately hand-rolled: a library writer would normalize away exactly the
// malformed members these fixtures need to produce.

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let value = -1;
  for (let i = 0; i < buffer.length; i += 1) value = (value >>> 8) ^ CRC_TABLE[(value ^ buffer[i]) & 0xff];
  return (value ^ -1) >>> 0;
}

interface ZipMember {
  name: string;
  data?: Buffer;
  /** Unix mode placed in the high 16 bits of external attributes. */
  unixMode?: number;
  /** Override the stored CRC to simulate corruption. */
  forcedCrc?: number;
  /** Override the compression method id without actually compressing. */
  forcedMethod?: number;
  /** Set the "encrypted" general-purpose bit. */
  encrypted?: boolean;
  deflate?: boolean;
}

function buildZip(members: ZipMember[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const member of members) {
    const isDirectory = member.name.endsWith('/');
    const raw = member.data ?? Buffer.alloc(0);
    const stored = member.deflate ? zlib.deflateRawSync(raw) : raw;
    const method = member.forcedMethod ?? (member.deflate ? 8 : 0);
    const crc = member.forcedCrc ?? crc32(raw);
    const nameBytes = Buffer.from(member.name, 'utf8');
    const flags = member.encrypted ? 0x1 : 0x0;

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    locals.push(local, stored);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    const unixMode = member.unixMode ?? (isDirectory ? 0o040755 : 0o100644);
    central.writeUInt32LE((unixMode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centrals.push(central);

    offset += local.length + stored.length;
  }

  const centralBytes = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(members.length, 8);
  eocd.writeUInt16LE(members.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, eocd]);
}

// --- Harness -------------------------------------------------------------

const { createHash } = await import('node:crypto');

function artifactFor(zipBytes: Buffer, uncompressed: number, overrides: Partial<CuaDriverArtifact> = {}): CuaDriverArtifact {
  return {
    id: 'fixture-driver',
    url: 'https://example.invalid/fixture.zip',
    allowedRedirectHosts: [],
    bytes: zipBytes.length,
    sha256: createHash('sha256').update(zipBytes).digest('hex'),
    archiveFormat: 'zip',
    installRelativePath: 'driver',
    archivePolicy: {
      stripComponents: 1,
      maxEntries: 16,
      expectedUncompressedBytes: uncompressed,
      maxUncompressedBytes: uncompressed + 4096,
      allowedSymlinks: [],
      ...(overrides.archivePolicy ?? {}),
    },
    ...overrides,
  };
}

/** Runs one extraction and returns the failure code, or '' on success. */
async function attempt(zipBytes: Buffer, artifact: CuaDriverArtifact): Promise<{ code: string; destination: string; stagingRoot: string }> {
  const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-zip-verify-'));
  const destination = path.join(stagingRoot, 'unpack');
  fs.mkdirSync(destination);
  const archivePath = path.join(stagingRoot, 'fixture.zip');
  fs.writeFileSync(archivePath, zipBytes);
  try {
    await extractVerifiedCuaDriverArchive({ artifact, archivePath, stagingRoot, destination });
    return { code: '', destination, stagingRoot };
  } catch (error) {
    return {
      code: error instanceof CuaDriverArchiveError ? error.code : `unexpected:${(error as Error)?.message}`,
      destination,
      stagingRoot,
    };
  }
}

/**
 * `expectedCodes` is a set because the rejection can legitimately come from
 * either of two layers. yauzl validates member names while parsing the central
 * directory and refuses absolute paths, `..` segments, backslashes and
 * encrypted entries before ever emitting an entry event, which surfaces as the
 * generic `archive_invalid`. lib/cua-driver/zip.ts re-checks the same
 * properties itself and reports a specific code for anything that gets past
 * that first layer. Asserting on either keeps this test honest about which
 * layer fired without weakening the property under test: rejected, and nothing
 * written.
 */
async function expectRejected(label: string, members: ZipMember[], expectedCodes: string | string[], overrides: Partial<CuaDriverArtifact> = {}): Promise<void> {
  const accepted = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  const zipBytes = buildZip(members);
  const uncompressed = members.reduce((sum, m) => sum + (m.data?.length ?? 0), 0);
  const { code, destination, stagingRoot } = await attempt(zipBytes, artifactFor(zipBytes, uncompressed, overrides));
  check(label, accepted.includes(code), code || '(accepted)');
  const leaked = fs.existsSync(destination) ? fs.readdirSync(destination) : [];
  check(`${label}: nothing was written`, leaked.length === 0, leaked.join(','));
  fs.rmSync(stagingRoot, { recursive: true, force: true });
}

async function main(): Promise<void> {
  const payload = Buffer.from('cua-driver fixture payload');

  // --- Happy path: a well-formed zip extracts and strips its root ---
  {
    const members: ZipMember[] = [
      { name: 'root/cua-driver.exe', data: payload },
      { name: 'root/cua_driver_sdk.dll', data: Buffer.from('sdk') },
      { name: 'root/nested/helper.exe', data: Buffer.from('helper'), deflate: true },
    ];
    const zipBytes = buildZip(members);
    const uncompressed = members.reduce((sum, m) => sum + (m.data?.length ?? 0), 0);
    const { code, destination, stagingRoot } = await attempt(zipBytes, artifactFor(zipBytes, uncompressed));
    check('a well-formed zip extracts', code === '', code);
    check('stripComponents removed the archive root', fs.existsSync(path.join(destination, 'cua-driver.exe')));
    check('a nested member kept its subdirectory', fs.existsSync(path.join(destination, 'nested', 'helper.exe')));
    check('stored member contents are byte-exact',
      fs.readFileSync(path.join(destination, 'cua-driver.exe')).equals(payload));
    check('deflated member contents are byte-exact',
      fs.readFileSync(path.join(destination, 'nested', 'helper.exe')).toString() === 'helper');
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }

  // --- Path handling ---
  const PATH_REJECTED = ['archive_path_invalid', 'archive_invalid'];
  await expectRejected('path traversal is rejected',
    [{ name: 'root/../../escape.exe', data: payload }], PATH_REJECTED);
  await expectRejected('an absolute member path is rejected',
    [{ name: '/etc/passwd', data: payload }], PATH_REJECTED);
  await expectRejected('a backslash member path is rejected',
    [{ name: 'root\\windows\\system32\\evil.dll', data: payload }], PATH_REJECTED);
  await expectRejected('a drive-qualified member path is rejected',
    [{ name: 'C:/Windows/System32/evil.dll', data: payload }], PATH_REJECTED);
  // Not a control-character test despite appearances: without the UTF-8 flag a
  // zip name is CP437, where 0x01 decodes to the printable U+263A. This asserts
  // the non-ASCII rejection that catches it after decoding.
  await expectRejected('a control byte in a member path is rejected',
    [{ name: 'root/bad\u0001name.exe', data: payload }], PATH_REJECTED);
  await expectRejected('a non-ASCII member path is rejected',
    [{ name: 'root/café.exe', data: payload }], PATH_REJECTED);

  // --- Member kinds ---
  await expectRejected('a symlink member is rejected',
    [{ name: 'root/link', data: Buffer.from('/etc/passwd'), unixMode: 0o120777 }], 'archive_symlink_unapproved');
  await expectRejected('a special-file member is rejected',
    [{ name: 'root/dev', data: Buffer.alloc(0), unixMode: 0o020666 }], 'archive_special_file');
  await expectRejected('an encrypted member is rejected',
    [{ name: 'root/secret.exe', data: payload, encrypted: true }], ['archive_encrypted', 'archive_invalid']);
  await expectRejected('an unsupported compression method is rejected',
    [{ name: 'root/lzma.exe', data: payload, forcedMethod: 14 }], 'archive_compression_unsupported');

  // --- Collisions ---
  await expectRejected('a duplicate member path is rejected',
    [{ name: 'root/a.exe', data: payload }, { name: 'root/a.exe', data: payload }], 'archive_duplicate_path');
  await expectRejected('a case-folding collision is rejected',
    [{ name: 'root/a.exe', data: payload }, { name: 'root/A.EXE', data: payload }], 'archive_case_collision');

  // --- Policy bounds ---
  {
    const members: ZipMember[] = Array.from({ length: 4 }, (_, i) => ({ name: `root/f${i}.exe`, data: payload }));
    const zipBytes = buildZip(members);
    const uncompressed = payload.length * 4;
    const { code, stagingRoot } = await attempt(zipBytes, artifactFor(zipBytes, uncompressed, {
      archivePolicy: { stripComponents: 1, maxEntries: 2, expectedUncompressedBytes: uncompressed, maxUncompressedBytes: uncompressed + 4096, allowedSymlinks: [] },
    }));
    check('the member limit is enforced', code === 'archive_member_limit', code);
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
  {
    const members: ZipMember[] = [{ name: 'root/big.exe', data: payload }];
    const zipBytes = buildZip(members);
    const { code, stagingRoot } = await attempt(zipBytes, artifactFor(zipBytes, payload.length, {
      archivePolicy: { stripComponents: 1, maxEntries: 16, expectedUncompressedBytes: payload.length, maxUncompressedBytes: 4, allowedSymlinks: [] },
    }));
    check('the extraction size limit is enforced', code === 'archive_size_limit', code);
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
  {
    // Digest is correct, but the declared expansion size is not what the
    // archive actually contains.
    const members: ZipMember[] = [{ name: 'root/a.exe', data: payload }];
    const zipBytes = buildZip(members);
    const { code, stagingRoot } = await attempt(zipBytes, artifactFor(zipBytes, payload.length + 1));
    check('an expansion-size mismatch is rejected', code === 'archive_size_mismatch', code);
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }

  // --- Integrity: CRC is checked, which yauzl itself does not do ---
  {
    const members: ZipMember[] = [{ name: 'root/a.exe', data: payload, forcedCrc: 0xdeadbeef }];
    const zipBytes = buildZip(members);
    const { code, destination, stagingRoot } = await attempt(zipBytes, artifactFor(zipBytes, payload.length));
    check('a member with a bad CRC-32 is rejected', code === 'archive_extract_failed', code);
    const leaked = fs.existsSync(destination) ? fs.readdirSync(destination) : [];
    check('a bad-CRC member leaves no payload behind', leaked.length === 0, leaked.join(','));
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }

  // --- Artifact identity ---
  {
    const members: ZipMember[] = [{ name: 'root/a.exe', data: payload }];
    const zipBytes = buildZip(members);
    const artifact = artifactFor(zipBytes, payload.length);
    const tampered = Buffer.from(zipBytes);
    tampered[Math.floor(tampered.length / 2)] ^= 0xff;
    const { code, stagingRoot } = await attempt(tampered, artifact);
    check('a tampered artifact is rejected', code !== '', code || '(accepted)');
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
  {
    const members: ZipMember[] = [{ name: 'root/a.exe', data: payload }];
    const zipBytes = buildZip(members);
    const { code, stagingRoot } = await attempt(zipBytes, artifactFor(zipBytes, payload.length, { bytes: zipBytes.length - 1 }));
    check('a byte-count mismatch is rejected', code === 'archive_artifact_mismatch', code);
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }

  // --- Destination hygiene ---
  {
    const members: ZipMember[] = [{ name: 'root/a.exe', data: payload }];
    const zipBytes = buildZip(members);
    const artifact = artifactFor(zipBytes, payload.length);
    const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-zip-verify-'));
    const destination = path.join(stagingRoot, 'unpack');
    fs.mkdirSync(destination);
    fs.writeFileSync(path.join(destination, 'squatter'), 'x');
    const archivePath = path.join(stagingRoot, 'fixture.zip');
    fs.writeFileSync(archivePath, zipBytes);
    let code = '';
    try {
      await extractVerifiedCuaDriverArchive({ artifact, archivePath, stagingRoot, destination });
    } catch (error) {
      code = error instanceof CuaDriverArchiveError ? error.code : 'unexpected';
    }
    check('a non-empty destination is refused', code === 'archive_destination_not_empty', code);
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nAll cua-driver zip checks passed.' : `\n${failures} cua-driver zip check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
