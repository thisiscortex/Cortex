[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'

# Parse the real installer and load only its inventory/vendor wrapper functions.
# Its download, elevation and install body is never executed by this verifier.
$source = Join-Path $PSScriptRoot 'install-local-concierge-windows-call-audio.ps1'
$tokens = $null
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }
$moduleSetup = $ast.Find({ param($node)
  $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -eq '$env:PSModulePath'
}, $true)
if (!$moduleSetup) { throw 'Missing child-local native module isolation.' }
. ([scriptblock]::Create($moduleSetup.Extent.Text))
foreach ($name in @('Get-FirstRegularFile', 'Get-VbCableDriverPaths', 'Get-VbCableInstallState', 'Invoke-VendorInstaller', 'Invoke-VerifiedPackage')) {
  $definition = $ast.Find({ param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name
  }, $true)
  if (!$definition) { throw "Missing installer function: $name" }
  . ([scriptblock]::Create($definition.Extent.Text))
}

function Assert([bool]$Condition, [string]$Message) {
  if (!$Condition) { throw $Message }
}
function Write-Fixture([string]$Path) {
  New-Item -ItemType Directory -Path (Split-Path -Parent $Path) -Force | Out-Null
  Set-Content -LiteralPath $Path -Value 'fixture'
}
function Write-Package([string]$Root, [string]$Architecture) {
  $directory = Join-Path $Root "System32\DriverStore\FileRepository\vbmmecable64_win10.inf_$($Architecture)_0123456789abcdef"
  $driver = if ($Architecture -eq 'arm64') { 'vbaudio_cable64arm_win10.sys' } else { 'vbaudio_cable64_win10.sys' }
  foreach ($name in @('vbMmeCable64_win10.inf', 'vbaudio_cable64_win10.cat', $driver)) {
    Write-Fixture (Join-Path $directory $name)
  }
  return (Join-Path $directory $driver)
}

$script:devices = @()
$script:drivers = @()
$script:services = @()
$script:queryFails = $false
function Get-CimInstance {
  param($ClassName, $Filter, $ErrorAction)
  if ($script:queryFails) { throw 'Fixture Windows inventory unavailable' }
  switch ($ClassName) {
    'Win32_PnPEntity' { return $script:devices }
    'Win32_PnPSignedDriver' { return $script:drivers }
    'Win32_SystemDriver' { return $script:services }
    default { throw 'Unexpected Windows query' }
  }
}
function Set-Registration([string]$Root, [string]$DriverPath, [bool]$Ready = $true) {
  Write-Fixture (Join-Path $Root 'INF\oem12.inf')
  $script:devices = @([pscustomobject]@{ DeviceID='ROOT\MEDIA\0002'; PNPClass='MEDIA'; Service='VBAudioVACMME'; HardwareID=@('VBAudioVACWDM'); Present=$true; ConfigManagerErrorCode=$(if ($Ready) { 0 } else { 14 }) })
  $script:drivers = @([pscustomobject]@{ DeviceID='ROOT\MEDIA\0002'; HardwareID='VBAudioVACWDM'; IsSigned=$true; DriverProviderName='VB-Audio Software'; InfName='oem12.inf'; DriverName=(Split-Path -Leaf $DriverPath) })
  $script:services = @([pscustomobject]@{ Name='VBAudioVACMME'; PathName=$DriverPath; Started=$Ready; State=$(if ($Ready) { 'Running' } else { 'Stopped' }) })
}
function Get-PnpDeviceProperty {
  param($InstanceId, $KeyName, $ErrorAction)
  $driver = $script:drivers | Where-Object { $_.DeviceID -eq $InstanceId } | Select-Object -First 1
  if (!$driver) { throw 'Fixture binding not found' }
  return @(
    [pscustomobject]@{ KeyName='DEVPKEY_Device_DriverInfPath'; Data=$driver.InfName },
    [pscustomobject]@{ KeyName='DEVPKEY_Device_DriverProvider'; Data=$driver.DriverProviderName },
    [pscustomobject]@{ KeyName='DEVPKEY_Device_DriverInfSection'; Data='VBCableInst.NTamd64' }
  )
}

# Replace the only process boundary. This test cannot start an installer/UAC.
$script:fakeExitCode = 1
$script:onInstall = $null
function Start-Process {
  param($FilePath, $ArgumentList, [switch]$Wait, [switch]$PassThru, $Verb, $WindowStyle)
  Assert ($Verb -eq 'RunAs' -and $Wait -and $PassThru -and $WindowStyle -eq 'Hidden') 'Vendor invocation contract changed.'
  if ($script:onInstall) { & $script:onInstall }
  return [pscustomobject]@{ ExitCode = $script:fakeExitCode }
}

# Transport/signature boundaries are fixtures; hash and ZIP extraction stay real.
function Invoke-WebRequest {
  param($Uri, $OutFile, [switch]$UseBasicParsing)
  Copy-Item -LiteralPath $script:archiveFixture -Destination $OutFile
}
function Get-AuthenticodeSignature {
  param($LiteralPath)
  if ($LiteralPath -like '*.sys' -and $script:drivers[0].IsSigned -ne $true) {
    return [pscustomobject]@{ Status='NotSigned'; SignerCertificate=$null }
  }
  return [pscustomobject]@{ Status='Valid'; SignerCertificate=[pscustomobject]@{ Subject='CN=BUREL VINCENT' } }
}

$tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')
$taskRoot = Join-Path $tempRoot ('cortex-call-assistant-probe-' + [Guid]::NewGuid().ToString('N'))
Assert ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($taskRoot)) -eq $tempRoot) 'Fixture must stay inside TEMP.'
New-Item -ItemType Directory -Path $taskRoot | Out-Null
try {
  $archiveSource = Join-Path $taskRoot 'source-archive'
  Write-Fixture (Join-Path $archiveSource 'fixture-setup.exe')
  $script:archiveFixture = Join-Path $taskRoot 'fixture.zip'
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($archiveSource, $script:archiveFixture)
  $fixturePackage = @{ Url='https://download.vb-audio.com/fixture.zip'; Label='Fixture'; SetupName='fixture-setup.exe'; Sha256=(Get-FileHash -LiteralPath $script:archiveFixture -Algorithm SHA256).Hash }
  $verifiedFixture = Invoke-VerifiedPackage $fixturePackage $taskRoot
  Assert ([bool](Get-FirstRegularFile @($verifiedFixture))) 'Native PowerShell hash/ZIP commands must work under an inherited PowerShell 7 module path.'
  $fixturePackage.Sha256 = '0' * 64
  $hashRejected = $false
  try { Invoke-VerifiedPackage $fixturePackage $taskRoot | Out-Null } catch { $hashRejected = $_.Exception.Message -match 'SHA-256' }
  Assert $hashRejected 'Module isolation must not weaken the pinned hash check.'
  Assert (!(Get-FirstRegularFile @(Get-VbCableDriverPaths $taskRoot))) 'Empty inventory must be missing.'
  foreach ($name in @('VBCABLE64.sys', 'VBCABLE.sys', 'vbaudio_cable64_win7.sys')) {
    $driver = Join-Path $taskRoot ('System32\drivers\' + $name)
    Write-Fixture $driver
    Assert ((Get-FirstRegularFile @(Get-VbCableDriverPaths $taskRoot)) -eq $driver) "Legacy $name was not found."
    $script:devices = @()
    $script:drivers = @()
    Assert (!(Get-VbCableInstallState $taskRoot).installed) 'A legacy file/stopped service without a registered device must not skip setup.'
    Set-Registration $taskRoot $driver
    Assert (Get-VbCableInstallState $taskRoot).ready 'A matching registered legacy driver should be detected.'
    $script:drivers[0].IsSigned = $false
    Assert (!(Get-VbCableInstallState $taskRoot).installed) 'An unsigned binding must not qualify.'
    $script:drivers[0].IsSigned = $true
    $script:devices[0].HardwareID = @('VBAudioVACAWDM')
    Assert (!(Get-VbCableInstallState $taskRoot).installed) 'CABLE-A is not VB-CABLE.'
    Remove-Item -LiteralPath $driver
  }
  foreach ($architecture in @('amd64', 'arm64')) {
    $driver = Write-Package $taskRoot $architecture
    Assert ((Get-FirstRegularFile @(Get-VbCableDriverPaths $taskRoot)) -eq $driver) "Modern $architecture package was not found."
    $script:devices = @()
    Assert (!(Get-VbCableInstallState $taskRoot).installed) 'A staged DriverStore package is not a registered device.'
    Set-Registration $taskRoot $driver $false
    $provisioned = Get-VbCableInstallState $taskRoot
    Assert ($provisioned.installed -and !$provisioned.ready -and $provisioned.status -eq 'provisioned') 'Registered/reboot-pending state is distinct from ready.'
    Set-Registration $taskRoot $driver
    Assert (Get-VbCableInstallState $taskRoot).ready 'A matching running modern driver should be detected.'
    $script:devices += [pscustomobject]@{ DeviceID='ROOT\MEDIA\0003'; PNPClass='MEDIA'; Service='VBAudioVACMME'; HardwareID=@('VBAudioVACWDM'); Present=$true; ConfigManagerErrorCode=10 }
    Assert (!(Get-VbCableInstallState $taskRoot).ready) 'A duplicate failed cable must not qualify as a normal running driver.'
    Set-Registration $taskRoot $driver
    Remove-Item -LiteralPath $driver
    Assert (!(Get-FirstRegularFile @(Get-VbCableDriverPaths $taskRoot))) 'INF/catalog alone must not satisfy the probe.'
    Write-Fixture $driver
    $catalog = Join-Path (Split-Path -Parent $driver) 'vbaudio_cable64_win10.cat'
    Remove-Item -LiteralPath $catalog
    Assert (!(Get-FirstRegularFile @(Get-VbCableDriverPaths $taskRoot))) 'Missing catalog must not satisfy the probe.'
    Remove-Item -LiteralPath $driver
  }
  $unrelated = Join-Path $taskRoot 'System32\DriverStore\FileRepository\vbmmecablea64_win10.inf_amd64_0123456789abcdef'
  foreach ($name in @('vbMmeCable64_win10.inf', 'vbaudio_cable64_win10.cat', 'vbaudio_cable64_win10.sys')) {
    Write-Fixture (Join-Path $unrelated $name)
  }
  Assert (!(Get-FirstRegularFile @(Get-VbCableDriverPaths $taskRoot))) 'Another cable product must not satisfy the probe.'

  # The package appears only during the fake vendor process, after preflight.
  $script:onInstall = { $registeredDriver = Write-Package $taskRoot 'amd64'; Set-Registration $taskRoot $registeredDriver }
  Invoke-VendorInstaller 'fixture.exe' @('-i', '-h') 'VB-CABLE' { (Get-VbCableInstallState $taskRoot).installed }
  $driver = Get-FirstRegularFile @(Get-VbCableDriverPaths $taskRoot)
  Assert ([bool]$driver) 'The post-install refresh did not find the new package.'
  Remove-Item -LiteralPath $driver
  $script:onInstall = $null
  $failed = $false
  $script:devices = @()
  Write-Fixture (Join-Path $taskRoot 'System32\drivers\vbaudio_cable64_win7.sys')
  try { Invoke-VendorInstaller 'fixture.exe' @('-i', '-h') 'VB-CABLE' { (Get-VbCableInstallState $taskRoot).installed } }
  catch { $failed = $_.Exception.Message -match 'expected dependency was not found' }
  Assert $failed 'A nonzero vendor exit without the driver must remain a failure.'
  $script:queryFails = $true
  $failed = $false
  try { Get-VbCableInstallState $taskRoot | Out-Null } catch { $failed = $true }
  Assert $failed 'Failed Windows queries must fail closed.'
  [Console]::WriteLine('PASS: PowerShell installer syntax, legacy/DriverStore inventory and fresh post-install verification.')
} finally {
  Assert ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($taskRoot)) -eq $tempRoot) 'Cleanup must stay inside TEMP.'
  Remove-Item -LiteralPath $taskRoot -Recurse -Force
}
