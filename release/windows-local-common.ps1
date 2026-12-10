# Source-only helpers for release-windows-local.ps1 (PowerShell 5.1 and 7).
function ConvertFrom-ReleaseJson {
  param([string]$Text)
  # PowerShell 7.5+ otherwise converts the ISO builtAt string into DateTime.
  if ((Get-Command ConvertFrom-Json).Parameters.ContainsKey('DateKind')) { return ConvertFrom-Json -InputObject $Text -DateKind String }
  return ConvertFrom-Json -InputObject $Text
}

function Assert-ReleaseSourceClean {
  $changes = @(git status --porcelain --untracked-files=no)
  if ($LASTEXITCODE -ne 0) { throw 'git status failed' }
  foreach ($change in $changes) {
    # Only an unstaged generated stamp may survive an interrupted build.
    if ($change -cne ' M version.json') { throw 'tracked working tree is not clean' }
    $file = Get-Item -LiteralPath (Join-Path $Root 'version.json')
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'version.json must be a regular file' }
    $stamp = ConvertFrom-ReleaseJson (Get-Content -LiteralPath $file.FullName -Raw)
    $keys = @($stamp.PSObject.Properties.Name | Sort-Object)
    foreach ($key in $keys) {
      if ($stamp.$key -isnot [string]) { throw 'dirty version.json is not a generated release stamp' }
    }
    if (($keys -join ',') -ne 'builtAt,commit,publishRepo,tag' -or
        $stamp.tag -cnotmatch '^v\d+\.\d+\.\d+$' -or
        $stamp.commit -cnotmatch '^[a-f0-9]{40}$' -or
        $stamp.builtAt -cnotmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$' -or
        $stamp.publishRepo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') {
      throw 'dirty version.json is not a generated release stamp'
    }
    [void][DateTime]::Parse($stamp.builtAt, [Globalization.CultureInfo]::InvariantCulture)
  }
}

function Resolve-ReleaseNode {
  $candidates = @()
  if ($env:CORTEX_RELEASE_NODE_BIN) {
    $candidate = $env:CORTEX_RELEASE_NODE_BIN
    if (Test-Path -LiteralPath $candidate -PathType Container) { $candidate = Join-Path $candidate 'node.exe' }
    $candidates = @($candidate)
  } else {
    $command = Get-Command node -ErrorAction SilentlyContinue
    if ($command) { $candidates += $command.Source }
    # Reuse an isolated runtime without changing the global Node default.
    $managed = Join-Path $env:LOCALAPPDATA 'cortex-release-tools'
    if (Test-Path -LiteralPath $managed) {
      $candidates += @(Get-ChildItem -LiteralPath $managed -Directory -Filter 'node-v22*' |
        ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -Filter node.exe -Recurse -File } |
        Sort-Object FullName -Descending | ForEach-Object { $_.FullName })
    }
  }
  foreach ($candidate in $candidates) {
    if (-not $candidate -or -not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
    $probe = & $candidate -p 'JSON.stringify({version:process.versions.node,arch:process.arch})'
    if ($LASTEXITCODE -ne 0) { continue }
    $runtime = $probe | ConvertFrom-Json
    if ([version]$runtime.version -ge [version]'22.12.0' -and [version]$runtime.version -lt [version]'23.0.0') {
      return @{ Path = (Resolve-Path -LiteralPath $candidate).Path; Arch = $runtime.arch }
    }
  }
  throw 'Node 22.12+ (<23) is required. Set CORTEX_RELEASE_NODE_BIN to an installed Node 22 executable or directory.'
}

function Get-ReleaseHeapOptions {
  param([string]$Options)
  $pattern = '(?<!\S)--max[-_]old[-_]space[-_]size(?:=|\s+)(\d+)'
  $heap = 8192
  foreach ($match in [regex]::Matches($Options, $pattern)) { $heap = [Math]::Max($heap, [int]$match.Groups[1].Value) }
  return (([regex]::Replace($Options, $pattern, '').Trim() + " --max-old-space-size=$heap").Trim())
}

function Get-GitHubRepo {
  $remote = git remote get-url origin 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  if ($remote -match '^(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)(.+?)(?:\.git)?$') { return $Matches[1] }
  return $null
}

function Invoke-ReleaseCandidate {
  param([string[]]$Arguments)
  # scripts/release-candidate.mjs owns the draft release candidate shared with
  # the macOS run. The token goes on its stdin, never into an environment that
  # a child process could inherit; it answers with one JSON line on stdout.
  $output = @($Token | & node $RcScript @Arguments)
  $exitCode = $LASTEXITCODE
  $text = ($output -join "`n").Trim()
  $result = if ($text) { ConvertFrom-ReleaseJson $text } else { $null }
  if ($exitCode -ne 0) {
    if ($result -and $result.error) { throw $result.error }
    throw "release candidate $($Arguments[0]) failed"
  }
  return $result
}

function Open-ReleaseCandidate {
  return Invoke-ReleaseCandidate @('open', '--repo', $PublishRepo, '--tag', $Tag, '--target', $PublishTarget,
    '--source-repo', $SourceRepo, '--commit', $Commit, '--prerelease', $(if ($PublishPrerelease) { 'true' } else { 'false' }),
    '--platform', 'windows', '--conflicts', 'Cortex-win-x64.zip,Cortex-win-arm64.zip,install.ps1,installer-artifacts.json,Cortex-Installer.exe')
}

function New-ReleaseZip {
  param([string]$Source, [string]$Destination)
  # Windows PowerShell 5.1's Compress-Archive stores `\` separators, which the
  # archive gate rejects; write every entry with `/` on both PowerShell versions.
  # .NET Framework (PowerShell 5.1) needs both assemblies; PowerShell 7 already
  # has the zip types loaded.
  foreach ($assembly in @('System.IO.Compression', 'System.IO.Compression.FileSystem')) {
    try { Add-Type -AssemblyName $assembly } catch { }
  }
  if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Force }
  $sourceRoot = (Resolve-Path -LiteralPath $Source).Path.TrimEnd('\', '/')
  $zip = [IO.Compression.ZipFile]::Open($Destination, [IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($item in @(Get-ChildItem -LiteralPath $sourceRoot -Recurse -Force)) {
      $relative = $item.FullName.Substring($sourceRoot.Length + 1).Replace('\', '/')
      if (-not $item.PSIsContainer) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $item.FullName, $relative, [IO.Compression.CompressionLevel]::Optimal)
      } elseif (-not (Get-ChildItem -LiteralPath $item.FullName -Force | Select-Object -First 1)) {
        # Keep empty directories, as Compress-Archive did.
        [void]$zip.CreateEntry("$relative/")
      }
    }
  } finally { $zip.Dispose() }
}

function Assert-PublishedAsset {
  param($Asset, [string]$Name, [long]$Size, [string]$Digest)
  if ($Asset.name -cne $Name -or $Asset.state -ne 'uploaded' -or $Asset.size -ne $Size -or $Asset.digest -cne $Digest) { throw "GitHub size/SHA256 verification failed for $Name" }
}

function Publish-Asset {
  param([long]$ReleaseId, [string]$File, [string]$Name)
  $size = (Get-Item -LiteralPath $File).Length
  $digest = 'sha256:' + (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
  $existing = @(Invoke-RestMethod -Uri "https://api.github.com/repos/$PublishRepo/releases/$ReleaseId/assets?per_page=100" -Headers $Headers -Method Get)
  foreach ($asset in ($existing | Where-Object { $_.name -ceq $Name })) {
    if ($asset.state -eq 'uploaded' -and $asset.size -eq $size -and $asset.digest -ceq $digest) { return $asset }
    Invoke-RestMethod -Uri "https://api.github.com/repos/$PublishRepo/releases/assets/$($asset.id)" -Headers $Headers -Method Delete | Out-Null
  }
  $encoded = [Uri]::EscapeDataString($Name)
  $asset = Invoke-RestMethod -Uri "https://uploads.github.com/repos/$PublishRepo/releases/$ReleaseId/assets?name=$encoded" -Headers $Headers -Method Post -InFile $File -ContentType 'application/octet-stream'
  Assert-PublishedAsset $asset $Name $size $digest
  $readback = Invoke-RestMethod -Uri "https://api.github.com/repos/$PublishRepo/releases/assets/$($asset.id)" -Headers $Headers -Method Get
  Assert-PublishedAsset $readback $Name $size $digest
  Write-Host "uploaded $($asset.browser_download_url)"
  return $readback
}
