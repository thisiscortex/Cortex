'use strict';

// Narrow, read-only prerequisite probe for macOS iPhone cellular-call relay.
// It intentionally learns only whether one Wi-Fi hardware port exists and its
// radio is on. It never asks for an SSID, scans networks, inspects accounts or
// devices, or mutates a system setting.

const childProcess = require('node:child_process');

const NETWORKSETUP_PATH = '/usr/sbin/networksetup';
const NETWORKSETUP_TIMEOUT_MS = 2_500;
const NETWORKSETUP_MAX_BUFFER_BYTES = 16 * 1024;

const READY = Object.freeze({ ready: true });
const NOT_READY = Object.freeze({ ready: false });

function runNetworksetup(execFile, args) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    try {
      execFile(NETWORKSETUP_PATH, args, {
        encoding: 'utf8',
        shell: false,
        timeout: NETWORKSETUP_TIMEOUT_MS,
        maxBuffer: NETWORKSETUP_MAX_BUFFER_BYTES,
        windowsHide: true,
      }, (error, stdout, stderr) => {
        if (error || typeof stdout !== 'string' || typeof stderr !== 'string' || stderr !== '') {
          finish(null);
          return;
        }
        finish(stdout);
      });
    } catch {
      finish(null);
    }
  });
}

function parseSingleWifiDevice(stdout) {
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout, 'utf8') > NETWORKSETUP_MAX_BUFFER_BYTES) {
    return null;
  }

  const normalized = stdout.replace(/\r\n/g, '\n');
  if (normalized.includes('\r')) return null;
  const blocks = normalized.split(/\n[\t ]*\n/);
  const devices = [];

  for (const block of blocks) {
    const lines = block.split('\n').filter((line) => line !== '');
    const portLines = lines.filter((line) => line.startsWith('Hardware Port: '));
    if (portLines.length !== 1 || portLines[0] !== 'Hardware Port: Wi-Fi') continue;

    const deviceLines = lines.filter((line) => line.startsWith('Device: '));
    if (deviceLines.length !== 1) return null;
    const device = deviceLines[0].slice('Device: '.length);
    // Current macOS Wi-Fi hardware ports use an enN BSD interface. Keep the
    // discovered argument narrow even though execFile never invokes a shell.
    if (!/^en\d{1,3}$/.test(device)) return null;
    devices.push(device);
  }

  return devices.length === 1 ? devices[0] : null;
}

function exactWifiPowerIsOn(stdout, device) {
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout, 'utf8') > NETWORKSETUP_MAX_BUFFER_BYTES) {
    return false;
  }
  return stdout === `Wi-Fi Power (${device}): On`
    || stdout === `Wi-Fi Power (${device}): On\n`
    || stdout === `Wi-Fi Power (${device}): On\r\n`;
}

function createMacosWifiReadinessProbe({ execFile = childProcess.execFile } = {}) {
  if (typeof execFile !== 'function') {
    throw new TypeError('The macOS Wi-Fi readiness probe dependencies are invalid.');
  }

  return async function probeMacosWifiReadiness() {
    const inventory = await runNetworksetup(execFile, ['-listallhardwareports']);
    const device = parseSingleWifiDevice(inventory);
    if (!device) return NOT_READY;

    const power = await runNetworksetup(execFile, ['-getairportpower', device]);
    return exactWifiPowerIsOn(power, device) ? READY : NOT_READY;
  };
}

module.exports = {
  NETWORKSETUP_PATH,
  NETWORKSETUP_TIMEOUT_MS,
  NETWORKSETUP_MAX_BUFFER_BYTES,
  createMacosWifiReadinessProbe,
};
