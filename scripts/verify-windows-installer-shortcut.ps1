[CmdletBinding()]
param([switch]$ChildFixture, [string]$Scratch)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($ChildFixture) {
  $tokens = $null; $errors = $null
  $ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $root 'install.ps1'), [ref]$tokens, [ref]$errors)
  if ($errors.Count) { throw 'Installer syntax errors.' }
  $function = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Set-InstallerShortcutAppId' }, $true)
  if (-not $function) { throw 'Missing installer shortcut identity function.' }
  . ([scriptblock]::Create($function.Extent.Text))
  $registration = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Register-InstallerNotificationAppId' }, $true)
  if (-not $registration) { throw 'Missing installer notification identity registration.' }
  . ([scriptblock]::Create($registration.Extent.Text))
  $shortcut = Join-Path $Scratch 'product with spaces.lnk'
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($shortcut)
  $link.TargetPath = Join-Path $env:WINDIR 'System32\notepad.exe'
  $link.Arguments = 'fixture arguments'
  $link.Save()
  foreach ($identity in @('com.local.cortex', 'com.appfactory123.w3i')) {
    Set-InstallerShortcutAppId $shortcut $identity
    $reader = New-Object -ComObject Shell.Application
    $item = $reader.NameSpace($Scratch).ParseName('product with spaces.lnk')
    if ($item.ExtendedProperty('System.AppUserModel.ID') -ne $identity) { throw 'Shortcut identity did not persist.' }
    if ($shell.CreateShortcut($shortcut).Arguments -ne 'fixture arguments') { throw 'Identity update changed launch arguments.' }
  }
  $rejected = $false
  try { Set-InstallerShortcutAppId $shortcut '../invalid' } catch { $rejected = $true }
  if (-not $rejected) { throw 'Unsafe shortcut identity was accepted.' }
  $fixtureId = 'com.cortex.fixture.' + [Guid]::NewGuid().ToString('N')
  $fixtureKey = 'Software\Classes\AppUserModelId\' + $fixtureId
  try {
    Register-InstallerNotificationAppId $fixtureId 'Installer registration fixture'
    $readback = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($fixtureKey)
    try {
      if ($readback.GetValue('DisplayName') -ne 'Installer registration fixture') { throw 'Notification identity display name did not persist.' }
    } finally { $readback.Dispose() }
    $rejected = $false
    try { Register-InstallerNotificationAppId '../invalid' 'Invalid fixture' } catch { $rejected = $true }
    if (-not $rejected) { throw 'Unsafe registry identity was accepted.' }
  } finally {
    [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($fixtureKey, $false)
  }
  Write-Host 'shortcut product identity fixture passed'
  exit 0
}
$Scratch = Join-Path ([IO.Path]::GetTempPath()) ('cortex-shortcut-fixture-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Scratch | Out-Null
try {
  foreach ($hostName in @('powershell.exe','pwsh.exe')) {
    & $hostName -NoProfile -ExecutionPolicy RemoteSigned -File $PSCommandPath -ChildFixture -Scratch $Scratch
    if ($LASTEXITCODE -ne 0) { throw "$hostName shortcut fixture failed." }
  }
} finally {
  $resolved = [IO.Path]::GetFullPath($Scratch)
  $allowed = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
  if (-not $resolved.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolved -Leaf) -notlike 'cortex-shortcut-fixture-*') { throw 'Unsafe shortcut fixture cleanup.' }
  if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
