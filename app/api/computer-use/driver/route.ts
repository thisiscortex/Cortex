import { NextResponse } from 'next/server';
import fs from 'node:fs';
import { CUA_DRIVER_BUNDLED_SOURCE_DIR } from '@/lib/paths';
import { resolveInside } from '@/lib/cua-driver/fs';
import { validateCuaDriverRuntimeDescriptor, CuaDriverRuntimeDescriptorError } from '@/lib/cua-driver/runtime-manifest';
import { runCuaDriverDoctor } from '@/lib/cua-driver/doctor';
import { mintCuaSessionKey } from '@/lib/cua/mcp-authorization';
import {
  cancelCuaDriverOperation,
  getCuaDriverInstallerStatus,
  runCuaDriverRepair,
  runCuaDriverUninstall,
  startCuaDriverInstall,
  CuaDriverInstallerError,
} from '@/lib/cua-driver/installer';
import { CuaDriverOperationError } from '@/lib/cua-driver/install-state';
import { CuaDriverProcessError } from '@/lib/cua-driver/process';

// No subscription check, no installedProducts write, no App Store coupling
// (docs/INTERFACES.md): the driver is a
// capability dependency of the existing computer_control feature, not a
// purchasable product. Startup and session opt-in share this installer with
// the explicit Chat HUD lifecycle controls.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CuaDriverAction = 'install' | 'repair' | 'uninstall' | 'cancel';

const CUA_DRIVER_PUBLIC_ERRORS: Readonly<Record<string, { status: number; error: string }>> = {
  descriptor_unreadable: { status: 500, error: 'The computer-use driver could not be prepared. Reinstall Cortex.' },
  descriptor_invalid: { status: 500, error: 'The computer-use driver could not be prepared. Reinstall Cortex.' },
  platform_unsupported: { status: 422, error: 'Computer use is not available on this platform yet.' },
  minimum_os_not_satisfied: { status: 422, error: 'This operating-system version is too old for the computer-use driver.' },
  insufficient_disk_space: { status: 409, error: 'Not enough free disk space to install the computer-use driver.' },
  download_hash_mismatch: { status: 502, error: 'The computer-use driver download failed verification. Try again.' },
  download_size_mismatch: { status: 502, error: 'The computer-use driver download failed verification. Try again.' },
  download_redirect_rejected: { status: 502, error: 'The computer-use driver download failed verification. Try again.' },
  download_http_error: { status: 502, error: 'Could not reach the computer-use driver download. Try again later.' },
  download_failed: { status: 502, error: 'Could not download the computer-use driver. Try again later.' },
  archive_artifact_mismatch: { status: 502, error: 'The computer-use driver package failed verification. Try again.' },
  archive_extract_failed: { status: 502, error: 'The computer-use driver package could not be extracted.' },
  codesign_verification_failed: { status: 502, error: 'The computer-use driver failed a security check. Try again.' },
  codesign_identity_mismatch: { status: 502, error: 'The computer-use driver failed a security check. Try again.' },
  quarantine_clear_failed: { status: 500, error: 'The computer-use driver could not be prepared for launch.' },
  probe_failed: { status: 500, error: 'The computer-use driver did not respond after installation.' },
  post_install_verification_failed: { status: 500, error: 'Installation could not be verified. Try repairing.' },
  unsafe_existing_install: { status: 409, error: 'The existing computer-use driver state is unsafe and was left untouched.' },
  activation_rollback_failed: { status: 500, error: 'Installation failed and the previous driver state could not be restored safely.' },
  operation_in_progress: { status: 409, error: 'A computer-use driver operation is already running.' },
  operation_not_active: { status: 409, error: 'That operation is no longer active.' },
  uninstall_failed: { status: 500, error: 'Uninstalling the computer-use driver failed.' },
};

function loadDescriptorJson(): unknown {
  const descriptorPath = resolveInside(CUA_DRIVER_BUNDLED_SOURCE_DIR, 'runtime-descriptor.json');
  return JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
}

function errorResponse(error: unknown): NextResponse {
  const typed = error instanceof CuaDriverInstallerError
    || error instanceof CuaDriverOperationError
    || error instanceof CuaDriverRuntimeDescriptorError
    || error instanceof CuaDriverProcessError;
  if (!typed) {
    return NextResponse.json(
      { error: 'The computer-use driver operation failed safely.', code: 'cua_driver_operation_failed' },
      { status: 500 },
    );
  }
  const rawCode = error.code;
  const code = /^[a-z0-9][a-z0-9._-]{0,127}$/.test(rawCode) ? rawCode : 'cua_driver_operation_failed';
  const mapped = CUA_DRIVER_PUBLIC_ERRORS[code];
  return NextResponse.json(
    { error: mapped?.error || 'The computer-use driver operation failed safely.', code },
    { status: mapped?.status || 500 },
  );
}

type CuaPermissionProbe = { accessibility: boolean; screenRecording: boolean };

/**
 * The driver runs as a child of the Electron main process via
 * EmbeddedCuaDriverHost, so it sits inside Cortex's macOS TCC responsibility
 * chain: `check_permissions` reports the *host app's* Accessibility and
 * Screen Recording grants, and the driver never raises a prompt of its own.
 * Keep this read-only (`prompt: false`) and fail to unknown if the
 * authenticated bridge is unavailable; a missing probe is never a denial.
 */
async function probeCuaDriverPermissions(): Promise<CuaPermissionProbe | null> {
  const bridgeUrl = process.env.ELECTRON_COMPUTER_CONTROL_URL;
  const bridgeToken = process.env.ELECTRON_COMPUTER_CONTROL_TOKEN;
  if (!bridgeUrl || !bridgeToken) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const response = await fetch(`${bridgeUrl}/cua/call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bridgeToken}` },
      body: JSON.stringify({
        sessionKey: mintCuaSessionKey({ provider: 'codex', slug: 'cua-driver-diagnostics', sessionId: 'permissions' }),
        action: 'permissions',
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
    // The Electron bridge returns the controller result directly as
    // `{ action, driverTool, result: { content, structuredContent } }`.
    // Do not expect another nested `result`: doing so silently turns a healthy
    // permission probe into `unknown` in the HUD.
    const driverResult = payload?.result as Record<string, unknown> | undefined;
    const data = (driverResult?.structuredContent ?? driverResult) as Record<string, unknown> | undefined;
    if (typeof data?.accessibility !== 'boolean' || typeof data?.screen_recording !== 'boolean') return null;
    return { accessibility: data.accessibility, screenRecording: data.screen_recording };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  try {
    const descriptorJson = loadDescriptorJson();
    const doctor = runCuaDriverDoctor(descriptorJson);
    const operation = getCuaDriverInstallerStatus();
    // Skipped where the OS has no consent model: the driver's Windows
    // `check_permissions` reports process privilege (`uia`, `integrity_level`),
    // not grants, so the probe could only ever come back unusable.
    const permissions = doctor.installed && doctor.permissions.model === 'macos-tcc'
      ? await probeCuaDriverPermissions()
      : null;
    if (permissions) {
      doctor.permissions = {
        accessibility: permissions.accessibility ? 'granted' : 'denied',
        screenRecording: permissions.screenRecording ? 'granted' : 'denied',
        // The grant that matters is Cortex's own, not a separate CuaDriver
        // one -- embedded mode has no separate driver grant to report.
        identity: 'Cortex',
        model: doctor.permissions.model,
      };
    }
    return NextResponse.json({ doctor, operation });
  } catch (error) {
    return errorResponse(error);
  }
}

function parseAction(value: unknown): CuaDriverAction | null {
  return value === 'install' || value === 'repair' || value === 'uninstall' || value === 'cancel' ? value : null;
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.', code: 'invalid_request' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !Object.prototype.hasOwnProperty.call(body, 'action')) {
    return NextResponse.json({ error: 'Invalid request body.', code: 'invalid_request' }, { status: 400 });
  }
  const action = parseAction((body as { action: unknown }).action);
  if (!action) {
    return NextResponse.json({ error: 'Unknown computer-use driver action.', code: 'invalid_action' }, { status: 400 });
  }
  try {
    // Validate the bundled descriptor up front so install/repair fail fast
    // with a clear error instead of failing deep inside the async worker.
    if (action === 'install' || action === 'repair') {
      validateCuaDriverRuntimeDescriptor(loadDescriptorJson());
    }
    const status = action === 'install'
      ? startCuaDriverInstall()
      : action === 'repair'
        ? runCuaDriverRepair()
        : action === 'uninstall'
          ? runCuaDriverUninstall()
          : cancelCuaDriverOperation();
    return NextResponse.json({ operation: status });
  } catch (error) {
    return errorResponse(error);
  }
}
