# Read-only host procedure. It cannot apply a migration or create a snapshot.
[CmdletBinding()]
param([switch]$Postcheck)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path $PSScriptRoot -Parent
$previousLocation = Get-Location
$previousUrl = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
$credentials = @{}
try {
  Set-Location -LiteralPath $root
  if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Use PowerShell 7.' }
  $branch = (git branch --show-current).Trim()
  if ($LASTEXITCODE -ne 0 -or $branch -cne 'codex/continue-04l-from-backup') { throw 'Unexpected branch.' }
  $head = (git rev-parse --verify 'HEAD^{commit}').Trim()
  if ($LASTEXITCODE -ne 0 -or $head -cnotmatch '^[0-9a-f]{40}$') { throw 'Invalid HEAD.' }
  $backup = (git rev-parse --verify 'refs/remotes/origin/backup/20261115-114533-candidate-04k4^{commit}').Trim()
  if ($LASTEXITCODE -ne 0 -or $head -cne $backup) { throw 'Backup reference mismatch.' }
  $context = (docker context show).Trim()
  if ($LASTEXITCODE -ne 0 -or $context -cne 'desktop-linux') { throw 'Unexpected Docker context; no automatic switch.' }
  $inspection = docker inspect novo-cp6-qa-pg17
  if ($LASTEXITCODE -ne 0) { throw 'Docker host access required.' }
  $qa = @($inspection | ConvertFrom-Json)[0]
  if ($qa.State.Status -cne 'running' -or $qa.State.Health.Status -cne 'healthy' -or $qa.Config.Image -cne 'postgres:17-alpine') { throw 'Unexpected QA container.' }
  $binding = @($qa.NetworkSettings.Ports.'5432/tcp')
  if ($binding.Count -ne 1 -or $binding[0].HostIp -cne '127.0.0.1' -or $binding[0].HostPort -cne '15436') { throw 'QA loopback mapping mismatch.' }
  $mounts = @($qa.Mounts)
  if ($mounts.Count -ne 1 -or $mounts[0].Type -cne 'volume' -or $mounts[0].Name -cne '801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905' -or $mounts[0].Destination -cne '/var/lib/postgresql/data' -or -not $mounts[0].RW) { throw 'QA volume mismatch.' }
  foreach ($entry in $qa.Config.Env) { $pair = $entry.Split('=', 2); $credentials[$pair[0]] = $pair[1] }
  if ($credentials.POSTGRES_USER -cne 'novo_qa' -or $credentials.POSTGRES_DB -cne 'novo_test' -or -not $credentials.POSTGRES_PASSWORD) { throw 'QA credential contract mismatch.' }
  $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -in @(4000, 5173, 8016) })
  if ($listeners.Count -ne 0) { throw 'Application acceptance listeners active; do not stop unrelated processes.' }
  $env:DATABASE_URL = 'postgresql://novo_qa:' + [Uri]::EscapeDataString($credentials.POSTGRES_PASSWORD) + '@127.0.0.1:15436/novo_test?schema=public'
  if ($Postcheck) { & node apps/api/prisma/review-qa-013-015.mjs --post }
  else { & node apps/api/prisma/review-qa-013-015.mjs }
  if ($LASTEXITCODE -ne 0) { throw 'Read-only PostgreSQL review failed.' }
} finally {
  if ($null -eq $previousUrl) {Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue}
  else {[Environment]::SetEnvironmentVariable('DATABASE_URL', $previousUrl, 'Process')}
  $credentials.Clear()
  Remove-Variable inspection, qa -ErrorAction SilentlyContinue
  Set-Location -LiteralPath $previousLocation.Path
}
