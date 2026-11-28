[CmdletBinding()]
param(
  [ValidateSet('Preflight','Apply')][string]$Mode='Preflight',
  [switch]$ConfirmExplicitApproval,[switch]$ConfirmSnapshotReviewed,
  [string]$SnapshotPath,[string]$SnapshotSha256,[string]$SnapshotRecordPath
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=Split-Path $PSScriptRoot -Parent
# Reviewed companion pins: never recalculate or accept changed code at runtime.
$componentPins=@{
  'scripts/qa-migrations-013-015-core-streamfix.ps1'='991AFE76FC235D317B463140701E84A12AE612502E5A0467A680FC6EB04E01CD'
  'scripts/review-qa-migrations-013-015.ps1'='C6568746CBF172C73579CA3A539321D4D92340B1DC87B8594D8EE6639858528F'
  'apps/api/prisma/review-qa-013-015.mjs'='D529BBA9C7E58A710014D5AED4F70B4E49A52211EABF345AE5143138CB6F5C8F'
  'docs/qa-migrations-013-015.review.json'='95BA3FCBE5170CDC24A2ED8DB7C634B7D33252AFAE0DBEA8E7C5198A631415D7'
}
foreach ($entry in $componentPins.GetEnumerator()) { if ((Get-FileHash -LiteralPath (Join-Path $root $entry.Key) -Algorithm SHA256).Hash -cne $entry.Value) { throw 'Reviewed operator component hash mismatch.' } }
. (Join-Path $PSScriptRoot 'qa-migrations-013-015-core-streamfix.ps1')
$oldLocation=Get-Location
$oldUrl=[Environment]::GetEnvironmentVariable('DATABASE_URL','Process')
$credentials=@{}
$stageState=@{path=$null}
function Assert-PrivateQaFile([string]$Path) {
  if (-not [IO.Path]::IsPathFullyQualified($Path)) { throw 'Absolute private file path required.' }
  $file=Get-Item -LiteralPath $Path
  if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Regular private file required.' }
  foreach ($denied in @($root,'I:\My Drive',(Join-Path $env:USERPROFILE '.codex'))) {
    $relative=[IO.Path]::GetRelativePath($denied,$file.FullName)
    if (-not [IO.Path]::IsPathFullyQualified($relative) -and $relative -ne '..' -and -not $relative.StartsWith('..'+[IO.Path]::DirectorySeparatorChar)) { throw 'Snapshot cannot be in repository/cloud/experiment roots.' }
  }
  for ($directory=$file.Directory; $null -ne $directory; $directory=$directory.Parent) { if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked snapshot ancestor rejected.' } }
  $allowed=@([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18','S-1-5-32-544')
  foreach ($pathToCheck in @($file.FullName,$file.DirectoryName)) { foreach ($rule in (Get-Acl -LiteralPath $pathToCheck).Access) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { throw 'Private ACL review required; permissions not modified.' }
  }}
  return $file
}
function Assert-QaStage($Stage,$Selected,$Manifest) {
  foreach ($item in @(Get-ChildItem -LiteralPath $Stage.path -Force)) {
    if ($item.Name -cnotin @('schema.prisma','migrations','review-before.json','review-after.json','migration.sanitized.log') -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Unexpected file/config in isolated staging.'}
  }
  $names=@(Get-ChildItem -LiteralPath (Join-Path $Stage.path 'migrations') -Directory -Force | Sort-Object Name | Select-Object -ExpandProperty Name)
  if (($names -join '|') -cne ($Selected.name -join '|') -or $names.Count -ne 15) { throw 'Staging inventory mismatch; 016 forbidden.' }
  foreach ($m in $Selected) {
    $directory=Join-Path $Stage.path ('migrations/'+$m.name)
    $files=@(Get-ChildItem -LiteralPath $directory -Force)
    if ($files.Count -ne 1 -or $files[0].Name -cne 'migration.sql' -or ($files[0].Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $files[0].FullName -Algorithm SHA256).Hash -ine $m.sha256) { throw 'Staged SQL fingerprint mismatch.' }
  }
  if ((Get-FileHash -LiteralPath (Join-Path $Stage.path 'schema.prisma')).Hash -ine $Manifest.schemaSha256 -or (Get-FileHash -LiteralPath (Join-Path $Stage.path 'migrations/migration_lock.toml')).Hash -ine $Manifest.lockSha256) { throw 'Staged schema/lock mismatch.' }
}
try {
  Set-Location -LiteralPath $root
  if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'PowerShell 7.4+ required.' }
  $manifest=Get-Content -LiteralPath 'docs/qa-migrations-013-015.review.json' -Raw | ConvertFrom-Json
  $operations=@{
    Review={ param($phase)
      if ($phase -eq 'After') { $result=& (Join-Path $PSScriptRoot 'review-qa-migrations-013-015.ps1') -Postcheck | ConvertFrom-Json }
      else { $result=& (Join-Path $PSScriptRoot 'review-qa-migrations-013-015.ps1') | ConvertFrom-Json }
      if ($LASTEXITCODE -ne 0) { throw 'Read-only host review failed.' }
      if ($phase -eq 'After' -and $null -ne $stageState.path) { $result | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $stageState.path 'review-after.json') -Encoding utf8 }
      return $result
    }
    VerifySnapshot={
      if ($SnapshotSha256 -cnotmatch '^[a-fA-F0-9]{64}$') { throw 'Reviewed snapshot checksum required.' }
      $file=Assert-PrivateQaFile $SnapshotPath
      $recordFile=Assert-PrivateQaFile $SnapshotRecordPath
      $stream=$null; $recordStream=$null
      try {
        $stream=[IO.File]::Open($file.FullName,'Open','Read','Read')
        $recordStream=[IO.File]::Open($recordFile.FullName,'Open','Read','Read')
        $reader=[IO.StreamReader]::new($recordStream,[Text.Encoding]::UTF8,$true,1024,$true)
        try {$record=$reader.ReadToEnd() | ConvertFrom-Json} finally {$reader.Dispose()}
        $hasher=[Security.Cryptography.SHA256]::Create()
        try {$hash=[Convert]::ToHexString($hasher.ComputeHash($stream))} finally {$hasher.Dispose()}
        if ($hash -ine $SnapshotSha256) { throw 'Snapshot checksum mismatch.' }
        Assert-Qa013015SnapshotRecord $record $manifest $hash
        $stream.Position=0; $header=[byte[]]::new(5)
        if ($stream.Read($header,0,5) -ne 5 -or [Text.Encoding]::ASCII.GetString($header) -cne 'PGDMP') { throw 'Custom-format snapshot required.' }
        # List-only parse: no --dbname, no restore, no snapshot creation.
        $stream.Position=0
        $start=[Diagnostics.ProcessStartInfo]::new((Get-Command docker.exe).Source)
        $start.UseShellExecute=$false; $start.CreateNoWindow=$true
        $start.RedirectStandardInput=$true; $start.RedirectStandardOutput=$true; $start.RedirectStandardError=$true
        foreach ($a in @('--context','desktop-linux','exec','-i','novo-cp6-qa-pg17','pg_restore','--list')) {$start.ArgumentList.Add($a)}
        $process=[Diagnostics.Process]::new(); $process.StartInfo=$start; $archiveError=$null
        try {
          if (-not $process.Start()) {throw 'Archive parser failed to start.'}
          $output=$process.StandardOutput.ReadToEndAsync(); $errorOutput=$process.StandardError.ReadToEndAsync()
          $copy=$stream.CopyToAsync($process.StandardInput.BaseStream)
          # pg_restore --list may finish before consuming all data blocks. Close input when copying finishes.
          $deadline=[datetime]::UtcNow.AddSeconds(30)
          while (-not $process.HasExited -and [datetime]::UtcNow -lt $deadline) {
            if ($copy.IsCompleted) { $process.StandardInput.Close() }
            [Threading.Thread]::Sleep(20)
          }
          if (-not $process.HasExited) { $process.Kill($true); $process.WaitForExit(); throw 'Archive listing timed out.' }
          try {$process.StandardInput.Close(); $null=$copy.GetAwaiter().GetResult()} catch {if ($process.ExitCode -ne 0) {throw 'Archive input failed.'}}
          $listing=$output.GetAwaiter().GetResult(); $null=$errorOutput.GetAwaiter().GetResult()
          if ($process.ExitCode -ne 0 -or $listing -notmatch '(?m)^;\s*dbname:\s*novo_test\s*$' -or $listing -notmatch '(?m)^;\s*Dumped from database version:\s*17[. ]' -or $listing -notmatch '\bTABLE\s+public\s+_prisma_migrations\b') {throw 'Snapshot archive listing/identity invalid.'}
        } catch {$archiveError=$_;throw}
        finally {
          try {$null=$process.Dispose()} catch {
            if ($null -eq $archiveError) {throw}
            $archiveError.Exception.Data['QaArchiveProcessCleanupFailed']=$true
            Write-Warning 'Archive process cleanup also failed; the archive error is preserved.'
          }
        }
        return [pscustomobject]@{Kind='NOVO_QA_SNAPSHOT_LEASE_V1';Record=$record;Sha256=$hash;Stream=$stream;RecordStream=$recordStream;Directory=$file.DirectoryName}
      } catch {
        $primary=$_
        try {Close-Qa013015SnapshotLease ([pscustomobject]@{Kind='NOVO_QA_SNAPSHOT_LEASE_V1';Stream=$stream;RecordStream=$recordStream})}
        catch {$primary.Exception.Data['QaSnapshotCleanupFailureCount']=1;Write-Warning 'Snapshot acquisition cleanup also failed; the original validation error is preserved.'}
        throw $primary
      }
    }
    Stage={ param($selected)
      $directory=Split-Path (Get-Item -LiteralPath $SnapshotPath).FullName -Parent
      $path=Join-Path $directory ('qa-013-015-'+[guid]::NewGuid().ToString('N'))
      New-Item -ItemType Directory -Path $path | Out-Null
      $stageState.path=$path
      foreach ($m in $selected) {
        $destination=Join-Path $path ('migrations/'+$m.name); New-Item -ItemType Directory -Path $destination | Out-Null
        [IO.File]::WriteAllBytes((Join-Path $destination 'migration.sql'),[IO.File]::ReadAllBytes((Join-Path $root ('apps/api/prisma/migrations/'+$m.name+'/migration.sql'))))
      }
      Copy-Item -LiteralPath 'apps/api/prisma/schema.prisma' -Destination (Join-Path $path 'schema.prisma')
      Copy-Item -LiteralPath 'apps/api/prisma/migrations/migration_lock.toml' -Destination (Join-Path $path 'migrations/migration_lock.toml')
      return [pscustomobject]@{path=$path;names=@($selected.name)}
    }
    VerifyStage={param($stage,$selected) Assert-QaStage $stage $selected $manifest}
    Deploy={param($stage)
      Assert-QaStage $stage @(Get-Qa013015Selection $manifest) $manifest
      $raw=docker inspect novo-cp6-qa-pg17; if ($LASTEXITCODE -ne 0){throw 'QA unavailable.'}
      $qa=@($raw | ConvertFrom-Json)[0]
      foreach ($entry in $qa.Config.Env){$pair=$entry.Split('=',2);$credentials[$pair[0]]=$pair[1]}
      if ($credentials.POSTGRES_USER -cne 'novo_qa' -or $credentials.POSTGRES_DB -cne 'novo_test' -or -not $credentials.POSTGRES_PASSWORD){throw 'QA credential scope mismatch.'}
      $env:DATABASE_URL='postgresql://novo_qa:'+ [Uri]::EscapeDataString($credentials.POSTGRES_PASSWORD)+'@127.0.0.1:15436/novo_test?schema=public'
      # Same private connection URL is authenticated immediately before Prisma deploy.
      $check=& node apps/api/prisma/review-qa-013-015.mjs | ConvertFrom-Json
      if ($LASTEXITCODE -ne 0){throw 'Final host identity check failed.'}
      Assert-Qa013015Review $check $manifest Before
      $check | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $stage.path 'review-before.json') -Encoding utf8
      $cli=Join-Path $root 'apps/api/node_modules/prisma/build/index.js'
      if ((Get-Content -LiteralPath (Join-Path $root 'apps/api/node_modules/prisma/package.json') -Raw | ConvertFrom-Json).version -cne '6.19.3') {throw 'Prisma CLI version requires review.'}
      # Discover no workspace config/env while deploying: cwd and --schema both target isolated staging.
      $migrationLocation=Get-Location
      try {
        Set-Location -LiteralPath $stage.path
        $output=& node $cli migrate deploy --schema (Join-Path $stage.path 'schema.prisma') 2>&1
        $code=$LASTEXITCODE
      } finally {Set-Location -LiteralPath $migrationLocation.Path}
      ($output | Out-String).Replace($env:DATABASE_URL,'[REDACTED_URL]').Replace($credentials.POSTGRES_PASSWORD,'[REDACTED_SECRET]').Replace([Uri]::EscapeDataString($credentials.POSTGRES_PASSWORD),'[REDACTED_SECRET]') | Set-Content -LiteralPath (Join-Path $stage.path 'migration.sanitized.log') -Encoding utf8
      if ($code -ne 0){throw 'Migration failed. STOP; no retry/reset/resolve/restore.'}
    }
    ReleaseSnapshot={param($snapshot) Close-Qa013015SnapshotLease $snapshot}
  }
  Invoke-Qa013015Workflow -Mode $Mode -ConfirmExplicitApproval ([bool]$ConfirmExplicitApproval) -ConfirmSnapshotReviewed ([bool]$ConfirmSnapshotReviewed) -Manifest $manifest -Operations $operations | ConvertTo-Json -Depth 12
} finally {
  if ($null -eq $oldUrl) {Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue}
  else {[Environment]::SetEnvironmentVariable('DATABASE_URL',$oldUrl,'Process')}
  $credentials.Clear()
  Set-Location -LiteralPath $oldLocation.Path
}
