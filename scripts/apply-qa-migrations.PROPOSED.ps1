# PREPARED FOR REVIEW ONLY. Not executed during migration preparation.
[CmdletBinding()]
param(
  [switch]$ConfirmExplicitApproval,
  [switch]$ConfirmSnapshotReviewed,
  [string]$SnapshotPath,
  [string]$SnapshotSha256
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $ConfirmExplicitApproval -or -not $ConfirmSnapshotReviewed) { throw 'Separate explicit migration authorization and reviewed QA snapshot required.' }
if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Use PowerShell 7.4 or newer.' }
if (-not [IO.Path]::IsPathFullyQualified($SnapshotPath) -or $SnapshotSha256 -cnotmatch '^[0-9a-fA-F]{64}$') { throw 'Absolute private snapshot path and reviewed SHA-256 required.' }
$root = Split-Path $PSScriptRoot -Parent
$previousLocation = Get-Location
$previousUrl = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
$credentials = @{}
$snapshot = $null
try {
  Set-Location -LiteralPath $root
  $file = Get-Item -LiteralPath $SnapshotPath
  if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Snapshot must be a regular private file.' }
  foreach ($denied in @($root, 'I:\My Drive', (Join-Path $env:USERPROFILE '.codex'))) {
    $relative = [IO.Path]::GetRelativePath($denied, $file.FullName)
    if (-not [IO.Path]::IsPathFullyQualified($relative) -and $relative -ne '..' -and -not $relative.StartsWith('..' + [IO.Path]::DirectorySeparatorChar)) { throw 'Snapshot must be outside repository, cloud and experiment roots.' }
  }
  $allowedSids = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544')
  foreach ($target in @($file.FullName, $file.DirectoryName)) {
    foreach ($rule in (Get-Acl -LiteralPath $target).Access) {
      $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
      if ($rule.AccessControlType -eq 'Allow' -and $sid -notin $allowedSids) { throw 'Snapshot ACL requires operator review; no permission changes performed.' }
    }
  }
  # Keep an OS read lock through deployment so the reviewed snapshot cannot be overwritten/deleted.
  $snapshot = [IO.File]::Open($file.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  $sha = [Security.Cryptography.SHA256]::Create()
  try { $actual = [Convert]::ToHexString($sha.ComputeHash($snapshot)) } finally { $sha.Dispose() }
  if ($actual -ine $SnapshotSha256) { throw 'Snapshot hash mismatch.' }
  $snapshot.Position = 0
  $header = [byte[]]::new(5)
  if ($snapshot.Read($header, 0, 5) -ne 5 -or [Text.Encoding]::ASCII.GetString($header) -cne 'PGDMP') { throw 'Not a PostgreSQL custom-format snapshot.' }
  # Human review must also verify archive listing, target identity, completeness and quiescence.
  $review = & (Join-Path $PSScriptRoot 'review-qa-migrations.ps1') | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or -not $review.readyForMigration) { throw 'Migration candidate BLOCKED. Do not bypass transaction/hash review.' }
  $expectedPending = @('202611200013_catering_vendor_fees', '202611200014_funding_categories_ledger', '202611200015_financing_procurement', '202611200016_backup_catalogue')
  if (($review.pending -join '|') -cne ($expectedPending -join '|')) { throw 'Unexpected pending migration inventory.' }
  $manifest = Get-Content -LiteralPath (Join-Path $root 'docs/qa-migrations-013-016.review.json') -Raw | ConvertFrom-Json
  # Capture immutable reviewed SQL/schema outside the worktree. Keep staging on success/failure.
  $stage = Join-Path $file.DirectoryName ('migration-candidate-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $stage -ErrorAction Stop | Out-Null
  foreach ($migration in $manifest.migrations) {
    $source = Join-Path $root ('apps/api/prisma/migrations/' + $migration.name + '/migration.sql')
    $bytes = [IO.File]::ReadAllBytes($source)
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { $hash = [Convert]::ToHexString($hasher.ComputeHash($bytes)) } finally { $hasher.Dispose() }
    if ($hash -ine $migration.sha256) { throw 'Reviewed SQL changed during staging.' }
    $directory = Join-Path $stage ('migrations/' + $migration.name)
    New-Item -ItemType Directory -Path $directory | Out-Null
    [IO.File]::WriteAllBytes((Join-Path $directory 'migration.sql'), $bytes)
  }
  $schemaSource = Join-Path $root 'apps/api/prisma/schema.prisma'
  $schemaTarget = Join-Path $stage 'schema.prisma'
  Copy-Item -LiteralPath $schemaSource -Destination $schemaTarget
  if ((Get-FileHash -LiteralPath $schemaTarget -Algorithm SHA256).Hash -ine $manifest.schemaSha256) { throw 'Reviewed schema changed.' }
  $lock = Join-Path $root 'apps/api/prisma/migrations/migration_lock.toml'
  Copy-Item -LiteralPath $lock -Destination (Join-Path $stage 'migrations/migration_lock.toml')
  if ((Get-FileHash -LiteralPath (Join-Path $stage 'migrations/migration_lock.toml') -Algorithm SHA256).Hash -ine $manifest.lockSha256) { throw 'Reviewed migration lock changed.' }
  $inspection = docker inspect novo-cp6-qa-pg17
  if ($LASTEXITCODE -ne 0) { throw 'QA container unavailable.' }
  $qa = @($inspection | ConvertFrom-Json)[0]
  foreach ($entry in $qa.Config.Env) { $pair = $entry.Split('=',2); $credentials[$pair[0]] = $pair[1] }
  if ($credentials.POSTGRES_USER -cne 'novo_qa' -or $credentials.POSTGRES_DB -cne 'novo_test' -or -not $credentials.POSTGRES_PASSWORD) { throw 'QA credentials changed.' }
  $env:DATABASE_URL = 'postgresql://novo_qa:' + [Uri]::EscapeDataString($credentials.POSTGRES_PASSWORD) + '@127.0.0.1:15436/novo_test?schema=public'
  # Repeat host identity/volume/role/data checks immediately before native migration execution.
  $lastReview = & (Join-Path $PSScriptRoot 'review-qa-migrations.ps1') | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or -not $lastReview.readyForMigration) { throw 'Final preflight failed.' }
  $review | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $stage 'review-before.json') -Encoding utf8
  $cliOutput = & node (Join-Path $root 'apps/api/node_modules/prisma/build/index.js') migrate deploy --schema $schemaTarget 2>&1
  $migrationExit = $LASTEXITCODE
  $safeOutput = ($cliOutput | Out-String).Replace($env:DATABASE_URL, '[REDACTED_URL]').Replace($credentials.POSTGRES_PASSWORD, '[REDACTED_SECRET]').Replace([Uri]::EscapeDataString($credentials.POSTGRES_PASSWORD), '[REDACTED_SECRET]')
  $safeOutput | Set-Content -LiteralPath (Join-Path $stage 'migration-output.sanitized.log') -Encoding utf8
  if ($migrationExit -ne 0) { throw 'Migration failed. STOP; no automatic retry, resolve, rollback or restore.' }
  $post = & (Join-Path $PSScriptRoot 'review-qa-migrations.ps1') -Postcheck | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or $post.status -cne 'MIGRATION_HISTORY_AND_STRUCTURE_POSTCHECK_PASS') { throw 'Read-only postcheck failed. STOP; do not repair history automatically.' }
  $post | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $stage 'review-after.json') -Encoding utf8
  Write-Host 'Migration history and structural postcheck PASS. Feature integration NOT RUN; no restore performed.'
} finally {
  if ($null -ne $snapshot) { $snapshot.Dispose() }
  [Environment]::SetEnvironmentVariable('DATABASE_URL', $previousUrl, 'Process')
  $credentials.Clear()
  Remove-Variable inspection, qa -ErrorAction SilentlyContinue
  Set-Location -LiteralPath $previousLocation.Path
}
