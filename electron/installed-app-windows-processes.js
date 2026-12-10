'use strict';

const path = require('node:path');
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function powershell() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function ownedProcesses(root, exec) {
  const script = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId,ExecutablePath,@{Name='IsMain';Expression={$_.CommandLine -notmatch '(?:^|\\s)--type='}},@{Name='CreationDate';Expression={$_.CreationDate.ToUniversalTime().ToString('o')}} | ConvertTo-Json -Compress";
  const result = await exec(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script]);
  const rows = JSON.parse(result.stdout.trim() || '[]');
  return (Array.isArray(rows) ? rows : [rows]).filter((row) => {
    if (!Number.isSafeInteger(row.ProcessId) || row.ProcessId <= 1 || typeof row.ExecutablePath !== 'string') return false;
    const relative = path.relative(root, row.ExecutablePath);
    return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)
      && path.basename(row.ExecutablePath).toLowerCase() === 'cortexminiapp.exe';
  });
}

async function runningWindowsApps(root, exec) {
  const rows = await ownedProcesses(root, exec);
  return new Set(rows.flatMap((row) => {
    const segments = path.relative(root, row.ExecutablePath).split(path.sep);
    return row.IsMain && segments.length === 3 && ID.test(segments[0]) && segments[1] === 'app' ? [segments[0]] : [];
  }));
}

async function stopWindowsOwner(owner, exec) {
  for (const row of await ownedProcesses(owner, exec)) {
    // Bind the kill to both PID and creation time. Never kill by process name,
    // or a recycled PID belonging to some other application.
    const exe = row.ExecutablePath.replace(/'/g, "''");
    const creation = String(row.CreationDate).replace(/'/g, "''");
    const script = `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${row.ProcessId}'; if ($p -and $p.ExecutablePath -eq '${exe}' -and $p.CreationDate.ToUniversalTime().ToString('o') -eq '${creation}') { & "$env:SystemRoot\\System32\\taskkill.exe" /PID ${row.ProcessId} /T /F | Out-Null }`;
    await exec(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script]);
  }
  if ((await ownedProcesses(owner, exec)).length) throw new Error('Windows native app processes did not stop.');
}

async function focusWindowsOwner(owner, exec) {
  for (const row of await ownedProcesses(owner, exec)) {
    const exe = row.ExecutablePath.replace(/'/g, "''");
    const creation = String(row.CreationDate).replace(/'/g, "''");
    const script = `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${row.ProcessId}'; if ($p -and $p.ExecutablePath -eq '${exe}' -and $p.CreationDate.ToUniversalTime().ToString('o') -eq '${creation}') { $w=(Get-Process -Id ${row.ProcessId}).MainWindowHandle; if ($w -ne 0) { Add-Type 'using System; using System.Runtime.InteropServices; public static class MiniAppFocus { [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }'; [MiniAppFocus]::ShowWindowAsync($w,9) | Out-Null; [MiniAppFocus]::SetForegroundWindow($w) | Out-Null } }`;
    await exec(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script]);
  }
}

module.exports = { focusWindowsOwner, runningWindowsApps, stopWindowsOwner };
