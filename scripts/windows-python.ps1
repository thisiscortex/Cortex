# Shared Windows Python qualification. This file defines functions only so the
# setup script and its hermetic verifier execute the same bounded resolver.

function ConvertTo-CortexWindowsArgument {
  param([AllowEmptyString()][string]$Value)
  if ($Value -notmatch '[\s"]' -and $Value.Length -gt 0) { return $Value }
  $builder = New-Object System.Text.StringBuilder
  [void]$builder.Append('"')
  $slashes = 0
  foreach ($character in $Value.ToCharArray()) {
    if ($character -eq '\') { $slashes += 1; continue }
    if ($character -eq '"') {
      [void]$builder.Append(('\' * (($slashes * 2) + 1)))
      [void]$builder.Append('"')
      $slashes = 0
      continue
    }
    if ($slashes -gt 0) { [void]$builder.Append(('\' * $slashes)); $slashes = 0 }
    [void]$builder.Append($character)
  }
  if ($slashes -gt 0) { [void]$builder.Append(('\' * ($slashes * 2))) }
  [void]$builder.Append('"')
  return $builder.ToString()
}

function Invoke-CortexBoundedProcess {
  param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [string[]]$Arguments = @(),
    [int]$TimeoutMs = 10000
  )
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $Exe
  $start.Arguments = (($Arguments | ForEach-Object { ConvertTo-CortexWindowsArgument -Value ([string]$_) }) -join ' ')
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $start
  try {
    if (-not $process.Start()) { return @{ Ok = $false; Reason = 'could not start' } }
    if (-not $process.WaitForExit($TimeoutMs)) {
      try { $process.Kill() } catch {}
      try { $process.WaitForExit(1000) | Out-Null } catch {}
      return @{ Ok = $false; Reason = "timed out after ${TimeoutMs}ms" }
    }
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    if ($process.ExitCode -ne 0) {
      $detail = ($stderr.Trim() -split "`r?`n" | Select-Object -Last 1)
      if (-not $detail) { $detail = "exit code $($process.ExitCode)" }
      return @{ Ok = $false; Reason = $detail; ExitCode = $process.ExitCode; Stdout = $stdout; Stderr = $stderr }
    }
    return @{ Ok = $true; ExitCode = 0; Stdout = $stdout; Stderr = $stderr }
  } catch {
    return @{ Ok = $false; Reason = $_.Exception.Message }
  } finally {
    $process.Dispose()
  }
}

function Test-CortexPythonCandidate {
  param(
    [Parameter(Mandatory = $true)][hashtable]$Candidate,
    [int]$TimeoutMs = 10000,
    [string]$StoreAliasRoot = (Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps')
  )
  $label = if ($Candidate.Label) { [string]$Candidate.Label } else { [string]$Candidate.Exe }
  $exe = [string]$Candidate.Exe
  $pre = @($Candidate.Pre)
  if ([string]::IsNullOrWhiteSpace($exe)) { return @{ Ok = $false; Label = $label; Reason = 'empty executable' } }

  $resolved = $exe
  if (-not [System.IO.Path]::IsPathRooted($resolved)) {
    $command = Get-Command $resolved -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $command) { return @{ Ok = $false; Label = $label; Reason = 'not found' } }
    $resolved = $command.Source
  }
  try {
    $full = [System.IO.Path]::GetFullPath($resolved)
    $store = if ($StoreAliasRoot) { [System.IO.Path]::GetFullPath($StoreAliasRoot).TrimEnd('\') + '\' } else { '' }
    if ($store -and $full.StartsWith($store, [System.StringComparison]::OrdinalIgnoreCase)) {
      return @{ Ok = $false; Label = $label; Reason = 'Windows Store execution alias is not a qualified interpreter' }
    }
  } catch {
    return @{ Ok = $false; Label = $label; Reason = 'invalid executable path' }
  }
  if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
    return @{ Ok = $false; Label = $label; Reason = 'executable path does not exist' }
  }

  $probe = 'import json,platform,struct,sys; print("CORTEX_PYTHON="+json.dumps({"executable":sys.executable,"version":"%d.%d.%d"%sys.version_info[:3],"architecture":platform.machine(),"bits":struct.calcsize("P")*8}))'
  $result = Invoke-CortexBoundedProcess -Exe $resolved -Arguments @($pre + @('-c', $probe)) -TimeoutMs $TimeoutMs
  if (-not $result.Ok) { return @{ Ok = $false; Label = $label; Reason = $result.Reason } }
  $line = @($result.Stdout -split "`r?`n" | Where-Object { $_ -like 'CORTEX_PYTHON=*' } | Select-Object -Last 1)
  if ($line.Count -eq 0) { return @{ Ok = $false; Label = $label; Reason = 'version probe returned no qualification record' } }
  try { $metadata = ($line[0].Substring('CORTEX_PYTHON='.Length) | ConvertFrom-Json) }
  catch { return @{ Ok = $false; Label = $label; Reason = 'version probe returned invalid JSON' } }
  try { $version = [version]$metadata.version }
  catch { return @{ Ok = $false; Label = $label; Reason = 'version probe returned an invalid version' } }
  if ($version -lt [version]'3.10.0' -or $version -ge [version]'3.13.0') {
    return @{ Ok = $false; Label = $label; Reason = "unsupported Python $version (requires 3.10-3.12)" }
  }
  if ([int]$metadata.bits -ne 64) {
    return @{ Ok = $false; Label = $label; Reason = "unsupported $($metadata.bits)-bit Python" }
  }
  $literal = [string]$metadata.executable
  if ([string]::IsNullOrWhiteSpace($literal)) { $literal = $resolved }
  return @{
    Ok = $true
    Label = $label
    Exe = $literal
    Pre = @()
    Version = $version.ToString()
    Architecture = [string]$metadata.architecture
    Bits = [int]$metadata.bits
  }
}

function Get-CortexPythonCandidates {
  $candidates = @()
  if ($env:PYTHON_BIN) { $candidates += @{ Exe = $env:PYTHON_BIN; Pre = @(); Label = 'PYTHON_BIN' } }
  $candidates += @{ Exe = 'py'; Pre = @('-3.12'); Label = 'py -3.12' }
  $candidates += @{ Exe = 'python3.12'; Pre = @(); Label = 'python3.12' }
  foreach ($candidatePath in @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'),
    (Join-Path $env:PROGRAMFILES 'Python312\python.exe')
  )) { $candidates += @{ Exe = $candidatePath; Pre = @(); Label = $candidatePath } }
  $candidates += @{ Exe = 'py'; Pre = @('-3'); Label = 'py -3' }
  foreach ($name in @('python3', 'python', 'python3.11', 'python3.10')) {
    $candidates += @{ Exe = $name; Pre = @(); Label = $name }
  }
  foreach ($candidatePath in @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python310\python.exe'),
    (Join-Path $env:PROGRAMFILES 'Python311\python.exe'),
    (Join-Path $env:PROGRAMFILES 'Python310\python.exe')
  )) { $candidates += @{ Exe = $candidatePath; Pre = @(); Label = $candidatePath } }
  return $candidates
}

function Resolve-CortexPython {
  param(
    [object[]]$Candidates = (Get-CortexPythonCandidates),
    [int]$TimeoutMs = 10000,
    [switch]$Quiet
  )
  foreach ($candidate in $Candidates) {
    $qualified = Test-CortexPythonCandidate -Candidate $candidate -TimeoutMs $TimeoutMs
    if ($qualified.Ok) { return $qualified }
    if (-not $Quiet) { Write-Warning "Rejected Python candidate $($qualified.Label): $($qualified.Reason)" }
  }
  return $null
}
