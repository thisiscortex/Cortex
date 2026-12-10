[CmdletBinding()]
param([switch]$ProbeOnly)

$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') { throw 'The Windows call-audio installer is Windows-only.' }

# A PowerShell 7/Electron parent may pass incompatible module locations into
# Windows PowerShell 5. This child needs only its own built-in Windows modules.
# Scope the correction to this process; never change the user's configuration.
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')

# These are the only Windows Call Assistant packages Cortex may fetch. The
# archive hashes and signer check make the checked-in release policy the trust
# boundary; the user never supplies an executable path or a download URL.
$packages = @{
  VoiceMeeter = @{
    Label = 'VoiceMeeter Banana'
    Url = 'https://download.vb-audio.com/Download_CABLE/VoicemeeterSetup_v2122.zip'
    Sha256 = 'FDA1C82522B4A8C87A89C5C50A56E7E25E3519B9E1F1A8E63475B8590FF09EE5'
    SetupName = 'voicemeeterprosetup.exe'
    Arguments = @('-i', '-h')
  }
  VbCable = @{
    Label = 'VB-CABLE'
    Url = 'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack45.zip'
    Sha256 = 'B950E39F01AF1D04EA623C8F6D8EB9B6EA5C477C637295FABF20631C85116BFB'
    SetupName = 'VBCABLE_Setup_x64.exe'
    Arguments = @('-i', '-h')
  }
}

function Get-FirstRegularFile([string[]]$Paths) {
  foreach ($candidate in $Paths) {
    if ((Test-Path -LiteralPath $candidate -PathType Leaf) -and
        !((Get-Item -LiteralPath $candidate).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      return (Get-Item -LiteralPath $candidate).FullName
    }
  }
  return $null
}

function Get-VbCableDriverPaths([string]$WindowsRoot = $env:SystemRoot) {
  # Retain the legacy layouts, including Pack45's pre-Windows-10 driver.
  Join-Path $WindowsRoot 'System32\drivers\VBCABLE64.sys'
  Join-Path $WindowsRoot 'System32\drivers\VBCABLE.sys'
  Join-Path $WindowsRoot 'System32\drivers\vbaudio_cable64_win7.sys'

  # Pack45's Windows 10/11 INF uses DIRID 13: the package's DriverStore
  # directory. Match only that INF/architecture and require its catalog too.
  $repository = Join-Path $WindowsRoot 'System32\DriverStore\FileRepository'
  $store = Get-Item -LiteralPath $repository -ErrorAction SilentlyContinue
  if (!$store -or !$store.PSIsContainer -or
      ($store.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
  foreach ($directory in Get-ChildItem -LiteralPath $repository -Directory -Filter 'vbmmecable64_win10.inf_*' -ErrorAction SilentlyContinue) {
    if (($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $directory.Name -notmatch '^vbmmecable64_win10\.inf_(amd64|arm64)_[a-f0-9]{16}$') { continue }
    $architecture = $Matches[1]
    $inf = Get-FirstRegularFile @((Join-Path $directory.FullName 'vbMmeCable64_win10.inf'))
    $catalog = Get-FirstRegularFile @((Join-Path $directory.FullName 'vbaudio_cable64_win10.cat'))
    if (!$inf -or !$catalog) { continue }
    $driver = if ($architecture -eq 'arm64') { 'vbaudio_cable64arm_win10.sys' } else { 'vbaudio_cable64_win10.sys' }
    Join-Path $directory.FullName $driver
  }
}

function Get-VbCableInstallState([string]$WindowsRoot = $env:SystemRoot) {
  # A leftover SYS/service or a staged package is not an installed PnP device.
  # Both modern and legacy INFs in the pinned archive use these exact IDs.
  $devices = @(Get-CimInstance -ClassName Win32_PnPEntity -Filter "PNPClass='MEDIA' AND Service='VBAudioVACMME'" -ErrorAction Stop | Where-Object {
    $_.Present -eq $true -and $_.PNPClass -ieq 'MEDIA' -and $_.Service -ieq 'VBAudioVACMME' -and
    (@($_.HardwareID) | Where-Object { $_ -imatch '^(ROOT\\)?VBAudioVACWDM$' })
  })
  $services = @(Get-CimInstance -ClassName Win32_SystemDriver -Filter "Name='VBAudioVACMME'" -ErrorAction Stop)
  foreach ($device in $devices) {
      # Read the live PnP binding. Win32_PnPSignedDriver can lag immediately
      # after setup, even when the signed package and device are registered.
      $binding = @{}
      foreach ($property in Get-PnpDeviceProperty -InstanceId $device.DeviceID -KeyName 'DEVPKEY_Device_DriverInfPath','DEVPKEY_Device_DriverProvider','DEVPKEY_Device_DriverInfSection' -ErrorAction Stop) {
        $binding[$property.KeyName] = $property.Data
      }
      $infName = $binding['DEVPKEY_Device_DriverInfPath']
      if ($infName -inotmatch '^oem[0-9]+\.inf$' -or
          $binding['DEVPKEY_Device_DriverProvider'] -ine 'VB-Audio Software' -or
          $binding['DEVPKEY_Device_DriverInfSection'] -inotmatch '^VBCableInst(?:\.NT(?:amd64|ARM64)?)?$') { continue }
      $inf = Get-FirstRegularFile @((Join-Path $WindowsRoot ('INF\' + $infName)))
      if (!$inf) { continue }
      $files = @(Get-VbCableDriverPaths $WindowsRoot)
      $service = $services | Where-Object {
        $_.Name -ieq 'VBAudioVACMME' -and
        $files -icontains [Environment]::ExpandEnvironmentVariables($_.PathName.Trim('"'))
      } | Select-Object -First 1
      if (!$service) { continue }
      $file = Get-FirstRegularFile @([Environment]::ExpandEnvironmentVariables($service.PathName.Trim('"')))
      if (!$file) { continue }
      $signature = Get-AuthenticodeSignature -LiteralPath $file
      if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate -or
          $signature.SignerCertificate.Subject -notmatch 'CN=(BUREL VINCENT|Vincent Burel|Microsoft Windows Hardware Compatibility Publisher)(,|$)') { continue }
      $ready = $devices.Count -eq 1 -and $device.ConfigManagerErrorCode -eq 0 -and $service.Started -eq $true -and $service.State -eq 'Running'
      return [pscustomobject]@{ installed = $true; ready = $ready; status = $(if ($ready) { 'ready' } else { 'provisioned' }) }
  }
  return [pscustomobject]@{ installed = $false; ready = $false; status = 'missing' }
}

if ($ProbeOnly) {
  # Shared read-only server probe. No download, elevation, or installer body.
  try { Get-VbCableInstallState | ConvertTo-Json -Compress }
  catch { [Console]::WriteLine('{"installed":false,"ready":false,"status":"unknown"}'); exit 1 }
  return
}

function Invoke-VerifiedPackage([hashtable]$Package, [string]$Root) {
  $url = [Uri]$Package.Url
  if ($url.Scheme -ne 'https' -or $url.Host -ine 'download.vb-audio.com') {
    throw "The $($Package.Label) source is outside the pinned official VB-Audio download host."
  }

  $zipPath = Join-Path $Root ($Package.SetupName + '.zip')
  $extractPath = Join-Path $Root ($Package.Label.Replace(' ', '-'))
  New-Item -ItemType Directory -Path $extractPath -Force | Out-Null

  [Console]::WriteLine("[Cortex] Fetching $($Package.Label) from the pinned official VB-Audio source.")
  Invoke-WebRequest -Uri $Package.Url -OutFile $zipPath -UseBasicParsing
  if (!(Test-Path -LiteralPath $zipPath -PathType Leaf)) {
    throw "The $($Package.Label) download did not produce an archive."
  }

  $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToUpperInvariant()
  if ($hash -cne $Package.Sha256) {
    throw "The $($Package.Label) archive failed its SHA-256 verification."
  }
  [Console]::WriteLine("[Cortex] Verified the $($Package.Label) archive hash.")

  Expand-Archive -LiteralPath $zipPath -DestinationPath $extractPath -Force
  $matches = @(
    Get-ChildItem -LiteralPath $extractPath -Recurse -File |
      Where-Object { $_.Name -ieq $Package.SetupName }
  )
  if ($matches.Count -ne 1) {
    throw "The verified $($Package.Label) archive did not contain exactly one $($Package.SetupName)."
  }
  $setup = $matches[0]
  if (($setup.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "The $($Package.SetupName) installer is a reparse point and will not be executed."
  }

  $signature = Get-AuthenticodeSignature -LiteralPath $setup.FullName
  if ($signature.Status -ne 'Valid' -or
      !$signature.SignerCertificate -or
      $signature.SignerCertificate.Subject -notmatch 'BUREL VINCENT') {
    throw "The $($Package.SetupName) installer failed Authenticode verification."
  }
  [Console]::WriteLine("[Cortex] Verified the $($Package.SetupName) Authenticode signature.")
  return $setup.FullName
}

function Invoke-VendorInstaller([string]$Path, [string[]]$Arguments, [string]$Label, [scriptblock]$InstalledProbe) {
  # -i and -h are the vendor-supported install and hidden-UI switches. RunAs
  # intentionally leaves Windows in charge of UAC and driver security prompts.
  $process = Start-Process -FilePath $Path -ArgumentList $Arguments -Wait -PassThru -Verb RunAs -WindowStyle Hidden
  if ($process.ExitCode -ne 0) {
    # The VB-Audio setup programs can return a nonzero status after completing
    # the driver copy/registration. The installed host artifact is the
    # authoritative result; do not turn a usable install into a false failure.
    # Refresh after setup: its DriverStore package directory may be new.
    $installed = & $InstalledProbe
    if ($installed) {
      [Console]::WriteLine("[Cortex] $Label installer returned exit code $($process.ExitCode), but the expected dependency is present; continuing.")
      return
    }
    throw "$Label installer failed with exit code $($process.ExitCode) and the expected dependency was not found."
  }
}

$voiceMeeterDllPaths = @(
  (Join-Path ${env:ProgramFiles(x86)} 'VB\Voicemeeter\VoicemeeterRemote64.dll'),
  (Join-Path $env:ProgramFiles 'VB\Voicemeeter\VoicemeeterRemote64.dll')
)
$voiceMeeterInstalled = Get-FirstRegularFile $voiceMeeterDllPaths
$vbCableInstalled = (Get-VbCableInstallState).installed
$voiceMeeter = $null
$vbCable = $null

$workRoot = Join-Path $env:TEMP ('cortex-call-assistant-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workRoot -Force | Out-Null
try {
  [Console]::WriteLine('[Cortex] Checking Windows call audio dependencies.')
  if ($vbCableInstalled) {
    [Console]::WriteLine('[Cortex] VB-CABLE is already installed; skipping its download and installer.')
  } else {
    $vbCable = Invoke-VerifiedPackage $packages.VbCable $workRoot
  }
  if ($voiceMeeterInstalled) {
    [Console]::WriteLine('[Cortex] VoiceMeeter Banana is already installed; skipping its download and installer.')
  } else {
    $voiceMeeter = Invoke-VerifiedPackage $packages.VoiceMeeter $workRoot
  }

  if (!$vbCable -and !$voiceMeeter) {
    [Console]::WriteLine('[Cortex] Windows Call Assistant audio dependencies are already installed.')
  } else {
    [Console]::WriteLine('[Cortex] Requesting administrator approval for the verified vendor installers.')
    if ($vbCable) { Invoke-VendorInstaller $vbCable $packages.VbCable.Arguments $packages.VbCable.Label { (Get-VbCableInstallState).installed } }
    if ($voiceMeeter) { Invoke-VendorInstaller $voiceMeeter $packages.VoiceMeeter.Arguments $packages.VoiceMeeter.Label { [bool](Get-FirstRegularFile $voiceMeeterDllPaths) } }
  }

  [Console]::WriteLine('[Cortex] Verifying the VoiceMeeter and VB-CABLE installation.')
  $voiceMeeterInstalled = Get-FirstRegularFile $voiceMeeterDllPaths
  $vbCableState = Get-VbCableInstallState
  $vbCableInstalled = $vbCableState.installed
  $missing = @()
  if (!$voiceMeeterInstalled) { $missing += 'VoiceMeeter Banana' }
  if (!$vbCableInstalled) { $missing += 'VB-CABLE' }
  if ($missing.Count -gt 0) {
    throw "Windows Call Assistant dependencies are still missing after installation: $($missing -join ', ')."
  }
  [Console]::WriteLine('INSTALLED VoiceMeeter-and-VB-CABLE')
  if (!$vbCableState.ready) { [Console]::WriteLine('[Cortex] VB-CABLE is registered with Windows; the driver is not yet running normally. Reboot Windows, then check audio readiness.') }
  [Console]::WriteLine('[Cortex] Restart Windows before using Call Assistant. Choose Start > Power > Restart, then open Cortex.')
} finally {
  if (Test-Path -LiteralPath $workRoot) {
    Remove-Item -LiteralPath $workRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
