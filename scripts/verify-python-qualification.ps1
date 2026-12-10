#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-python.ps1')

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}

$root = Join-Path ([System.IO.Path]::GetTempPath()) ('cortex python qualification ' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
try {
  $fixture = Join-Path $root 'fake python.ps1'
  @'
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)
$record = $env:CORTEX_FAKE_PYTHON_RECORD
if ($env:CORTEX_FAKE_PYTHON_SLEEP) { Start-Sleep -Milliseconds ([int]$env:CORTEX_FAKE_PYTHON_SLEEP) }
if ($env:CORTEX_FAKE_PYTHON_EXIT) { exit ([int]$env:CORTEX_FAKE_PYTHON_EXIT) }
Write-Output ("CORTEX_PYTHON=" + $record)
'@ | Set-Content -LiteralPath $fixture -Encoding UTF8
  $hostExe = (Get-Command powershell.exe).Source
  $candidate = @{ Exe = $hostExe; Pre = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $fixture); Label = 'working fixture' }

  $env:CORTEX_FAKE_PYTHON_RECORD = '{"executable":"C:\\Python 312\\python.exe","version":"3.12.9","architecture":"AMD64","bits":64}'
  $qualified = Test-CortexPythonCandidate -Candidate $candidate
  Assert-True $qualified.Ok 'a valid Python 3.12 fixture was rejected'
  Assert-True ($qualified.Exe -eq 'C:\Python 312\python.exe') 'a literal interpreter path containing spaces was not retained'

  $env:CORTEX_FAKE_PYTHON_EXIT = '5'
  $blocked = @{ Exe = $hostExe; Pre = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $fixture); Label = 'blocked fixture' }
  Remove-Item Env:CORTEX_FAKE_PYTHON_EXIT
  # The first fixture is made non-zero through a separate script so its state
  # cannot leak into the second candidate.
  $blockedScript = Join-Path $root 'blocked.ps1'
  'exit 5' | Set-Content -LiteralPath $blockedScript -Encoding ASCII
  $blocked.Pre = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $blockedScript)
  $resolved = Resolve-CortexPython -Candidates @($blocked, $candidate) -Quiet
  Assert-True ($resolved.Ok -and $resolved.Exe -eq 'C:\Python 312\python.exe') 'resolver did not continue after a blocked first candidate'

  $storeAlias = Test-CortexPythonCandidate -Candidate @{ Exe = 'C:\fake-store\python.exe'; Pre = @(); Label = 'Store alias' } -StoreAliasRoot 'C:\fake-store'
  Assert-True (-not $storeAlias.Ok -and $storeAlias.Reason -like '*Store*alias*') 'Windows Store alias was not rejected explicitly'

  $env:CORTEX_FAKE_PYTHON_RECORD = '{"executable":"C:\\Python39\\python.exe","version":"3.9.18","architecture":"AMD64","bits":64}'
  $unsupported = Test-CortexPythonCandidate -Candidate $candidate
  Assert-True (-not $unsupported.Ok -and $unsupported.Reason -like '*unsupported Python*') 'unsupported Python version was accepted'

  $env:CORTEX_FAKE_PYTHON_RECORD = '{"executable":"C:\\Python312\\python.exe","version":"3.12.9","architecture":"AMD64","bits":64}'
  $env:CORTEX_FAKE_PYTHON_SLEEP = '500'
  $timedOut = Test-CortexPythonCandidate -Candidate $candidate -TimeoutMs 50
  Remove-Item Env:CORTEX_FAKE_PYTHON_SLEEP
  Assert-True (-not $timedOut.Ok -and $timedOut.Reason -like '*timed out*') 'hung Python candidate did not time out'

  $missing = Resolve-CortexPython -Candidates @(@{ Exe = (Join-Path $root 'missing.exe'); Pre = @(); Label = 'missing' }) -Quiet
  Assert-True ($null -eq $missing) 'complete Python absence did not return null'

  $again = Resolve-CortexPython -Candidates @($candidate) -Quiet
  Assert-True ($again.Ok -and $again.Version -eq '3.12.9') 'existing valid Python installation was not qualified'
  Write-Host 'Windows Python qualification verification passed.'
} finally {
  Remove-Item Env:CORTEX_FAKE_PYTHON_RECORD -ErrorAction SilentlyContinue
  Remove-Item Env:CORTEX_FAKE_PYTHON_SLEEP -ErrorAction SilentlyContinue
  Remove-Item Env:CORTEX_FAKE_PYTHON_EXIT -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
