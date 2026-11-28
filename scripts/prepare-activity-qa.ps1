[CmdletBinding()]
param(
  [ValidateSet('Preflight','PostgreSQLIntegration','Acceptance','Migration','Recover')][string]$Mode = 'Preflight',
  [ValidateSet('Absent','Applied')][string]$MigrationState = 'Absent',
  [switch]$ConfirmReviewedCandidate,
  [switch]$ConfirmSyntheticWrites,
  [switch]$ConfirmMigration,
  [string]$RecoveryRunId
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$workspace = Split-Path $PSScriptRoot -Parent
$container = 'novo-cp6-qa-pg17'
$volume = '801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905'
$expectedIdentity = '7708760802101465122|170012|novo_test|novo_qa|public'
$ports = @(4000,5173,8016)
$identitySql = 'SELECT system_identifier::text || ''|'' || current_setting(''server_version_num'') || ''|'' || current_database() || ''|'' || current_user || ''|'' || current_schema() FROM pg_catalog.pg_control_system();'
$residueSql = 'SELECT count(*) FROM public."Tenant" WHERE starts_with(slug, ''e2e-'') OR starts_with(slug, ''activity-qa-'');'
$qaShell = 'test "$POSTGRES_USER" = novo_qa; test -n "$POSTGRES_PASSWORD"; export PGPASSWORD="$POSTGRES_PASSWORD" PGOPTIONS="-c default_transaction_read_only=on -c search_path=public"; actual=$(psql -X -w -h 127.0.0.1 -p 5432 -U novo_qa -d novo_test -Atq -v ON_ERROR_STOP=1 -c "$1"); test "$actual" = "$2"; case "$3" in credential) printf "%s" "$POSTGRES_PASSWORD" | base64 | tr -d "\n";; residue) psql -X -w -h 127.0.0.1 -p 5432 -U novo_qa -d novo_test -Atq -v ON_ERROR_STOP=1 -c "$4";; *) exit 1;; esac'

function Get-QaContainerId {
  $context = & $docker context show 2>$null
  if ($LASTEXITCODE -ne 0 -or $context -cne 'desktop-linux') { throw 'Expected the desktop-linux Docker context.' }
  $endpoint = & $docker context inspect --format '{{.Endpoints.docker.Host}}' desktop-linux 2>$null
  if ($LASTEXITCODE -ne 0 -or $endpoint -cne 'npipe:////./pipe/dockerDesktopLinuxEngine') { throw 'Unexpected Docker endpoint.' }
  $format = '{"id":{{json .Id}},"name":{{json .Name}},"running":{{json .State.Running}},"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},"image":{{json .Config.Image}},"ports":{{json .NetworkSettings.Ports}},"mounts":{{json .Mounts}}}'
  $raw = & $docker --context desktop-linux container inspect --format $format $container 2>$null
  if ($LASTEXITCODE -ne 0 -or $raw -isnot [string]) { throw 'Unable to inspect QA container.' }
  $detail = ConvertFrom-Json -InputObject $raw -AsHashtable
  $bindings = @($detail.ports['5432/tcp'])
  $mounts = @($detail.mounts | Where-Object Destination -CEQ '/var/lib/postgresql/data')
  if ($detail.id -cnotmatch '^[a-f0-9]{64}$' -or $detail.name -cne "/$container" -or
      $detail.running -ne $true -or $detail.health -cne 'healthy' -or $detail.image -cne 'postgres:17-alpine' -or
      $bindings.Count -ne 1 -or $bindings[0].HostIp -cne '127.0.0.1' -or $bindings[0].HostPort -cne '15436' -or
      $mounts.Count -ne 1 -or $mounts[0].Type -cne 'volume' -or $mounts[0].Name -cne $volume) {
    throw 'QA container, health, image, binding or volume did not match.'
  }
  return $detail.id
}

function Invoke-QaRead {
  param([string]$ContainerId, [ValidateSet('credential','residue')][string]$Mode)
  if ($ContainerId -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid verified QA container ID.' }
  # The SQL probes are read-only. The credential result is captured, never logged.
  $result = & $docker --context desktop-linux exec $ContainerId sh -ec $qaShell novo-qa "$identitySql" "$expectedIdentity" "$Mode" "$residueSql" 2>$null
  if ($LASTEXITCODE -ne 0 -or $result -isnot [string] -or $result.Length -eq 0) {
    throw "QA authentication, authenticated identity, or $Mode probe failed."
  }
  if ($Mode -ceq 'credential') {
    try { return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($result)) }
    catch { throw 'QA credential transport failed.' }
  }
  return $result
}

function Assert-NoAcceptanceListeners {
  $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -In $ports)
  if ($listeners.Count) {
    $detail = ($listeners | ForEach-Object { "$($_.LocalPort) PID $($_.OwningProcess)" }) -join ', '
    throw "Acceptance ports occupied: $detail."
  }
}

function Protect-Line {
  param([string]$Text)
  $clean = $Text -replace '(?i)postgres(?:ql)?://[^\s"''<>]+', '[redacted database URL]'
  foreach ($secret in @($password, $encodedPassword, $qaUrl)) {
    if (-not [string]::IsNullOrEmpty($secret)) { $clean = $clean.Replace($secret, '[redacted]') }
  }
  return $clean
}


function Get-ActivityEvidencePaths([string]$RunId, [string]$RunMode) {
  if ($RunId -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid evidence run ID.' }
  $names = switch -CaseSensitive ($RunMode) {
    'PostgreSQLIntegration' { @('run.json','events.jsonl','fixture-setup.log','fixture-setup.err','integration.log','integration.err',
      'integration.vitest.json','integration-result.json','fixture-recovery.log','fixture-recovery.err','evidence-manifest.json') }
    'Migration' { @('run.json','events.jsonl','migration.log','migration.err') }
    'Acceptance' { @('run.json','events.jsonl','fixture-setup.log','fixture-setup.err','integration.log','integration.err',
      'api.log','api.err','web.log','web.err','playwright.log','playwright.err','fixture-recovery.log','fixture-recovery.err') }
    default { throw 'Unrecognized evidence run mode.' }
  }
  return @($names | ForEach-Object { "work/activity-qa-$RunId/$_" })
}

function Assert-ActivityEvidenceRun([string]$RunId, [string]$RunMode) {
  $allowed = @(Get-ActivityEvidencePaths $RunId $RunMode)
  $directory = Join-Path $workspace "work/activity-qa-$RunId"
  foreach ($path in @((Join-Path $workspace 'work'),$directory)) {
    $item = Get-Item -LiteralPath $path -Force -ErrorAction Stop
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe evidence directory.' }
  }
  $record = Get-Content -Raw -LiteralPath (Join-Path $directory 'run.json') | ConvertFrom-Json
  if ($record.runId -cne $RunId -or $record.kind -cne 'activity-qa' -or $record.mode -cne $RunMode -or
      $record.identity.database -cne 'novo_test' -or $record.identity.role -cne 'novo_qa' -or
      $record.identity.schema -cne 'public' -or $record.identity.version -cne '170012' -or
      $record.identity.system -cne '7708760802101465122' -or $record.identity.started -cnotmatch '^[0-9]+[.][0-9]+$') {
    throw 'Evidence run provenance mismatch.'
  }
  $marker = Join-Path $workspace "work/e2e-job-$RunId.log"
  $jobRecord = Get-Item -LiteralPath $marker -Force -ErrorAction Stop
  if ($jobRecord.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe evidence job marker.' }
  if ((Get-Content -Raw -LiteralPath $marker).Trim() -cne "$RunId|$($record.sessionId)") { throw 'Evidence job provenance mismatch.' }
  foreach ($file in @(Get-ChildItem -LiteralPath $directory -Force)) {
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Evidence reparse point rejected.' }
    if ($file.PSIsContainer) {
      if ($RunMode -cin @('Acceptance','PostgreSQLIntegration') -and $file.Name -ceq 'uploads' -and
          @(Get-ChildItem -LiteralPath $file.FullName -Force).Count -eq 0) { continue }
      throw 'Unexpected evidence subdirectory.'
    }
    $relative = "work/activity-qa-$RunId/$($file.Name)"
    if ($relative -cnotin $allowed) { throw 'Unexpected evidence filename.' }
  }
  $events = @(Get-Content -LiteralPath (Join-Path $directory 'events.jsonl') | Where-Object { $_.Length -gt 0 })
  if (-not $events.Count) { throw 'Missing operator event provenance.' }
  $eventNames = @('preflight','migration','migration-applied','postcheck-database','postcheck-listeners','result',
    'fixture-setup','integration','playwright','listeners','recovery','fixture-recovery','integration-validated')
  foreach ($line in $events) {
    $event = $line | ConvertFrom-Json
    $time = [DateTimeOffset]::MinValue
    $stamp = if ($event.utc -is [DateTime]) { $event.utc.ToString('o') } else { [string]$event.utc }
    if ($event.runId -cne $RunId -or $event.event -cnotin $eventNames -or
        -not [DateTimeOffset]::TryParse($stamp,[ref]$time)) { throw 'Evidence event provenance mismatch.' }
  }
  # A failed result is valid evidence. Its failure status must never become a PASS here.
  return $allowed
}

function Assert-ActivityFingerprint($Entry) {
  if ($Entry.sha256 -cnotmatch '^[A-F0-9]{64}$') { throw 'Missing candidate fingerprint.' }
  $item = Get-Item -LiteralPath (Join-Path $workspace $Entry.path) -Force -ErrorAction Stop
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      (Get-FileHash -LiteralPath $item.FullName).Hash -cne $Entry.sha256) {
    throw "Candidate fingerprint mismatch: $($Entry.path)"
  }
  if ($null -ne $Entry.PSObject.Properties['bytes'] -and $item.Length -ne $Entry.bytes) {
    throw 'Historical evidence size differs.'
  }
}

function Assert-ActivityWorktree {
  $manifestPath = Join-Path $workspace 'docs/CP1-B2B-07D1_manifest.json'
  $manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
  $head = git rev-parse --verify 'HEAD^{commit}'
  if ($LASTEXITCODE -or $head -cnotmatch '^[0-9a-f]{40}$') { throw 'Invalid Git HEAD.' }
  $baseline = git rev-parse --verify 'refs/remotes/origin/backup/20261115-114533-candidate-04k4^{commit}'
  if ($LASTEXITCODE -or $head -cne $baseline) { throw 'Backup baseline mismatch.' }
  $branch = git branch --show-current
  if ($LASTEXITCODE -or $branch -cne 'codex/continue-04l-from-backup') { throw 'Branch mismatch.' }
  $expected = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
  foreach ($entry in $manifest.worktree) { $expected.Add($entry.path,$entry) }
  $runtime = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
  foreach ($record in $manifest.runtimeEvidence) {
    $allowed = @(Assert-ActivityEvidenceRun $record.runId $record.mode)
    foreach ($entry in $record.files) {
      if ($entry.path -cnotin $allowed) { throw 'Historical evidence path is outside its recorded run.' }
      Assert-ActivityFingerprint $entry
      $runtime.Add($entry.path,$entry)
    }
  }
  $active = @()
  if ($runDirectory -and $runId -cmatch '^[a-f0-9]{32}$' -and
      [IO.Path]::GetFullPath($runDirectory) -ceq [IO.Path]::GetFullPath((Join-Path $workspace "work/activity-qa-$runId"))) {
    $activeMode = if ($Mode -ceq 'Recover') {
      (Get-Content -Raw -LiteralPath (Join-Path $runDirectory 'run.json') | ConvertFrom-Json).mode
    } else { $Mode }
    $active = @(Assert-ActivityEvidenceRun $runId $activeMode)
  }
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $status = @(git --no-optional-locks status --porcelain=v1 --untracked-files=all --ignore-submodules=none)
  if ($LASTEXITCODE) { throw 'Git status failed.' }
  foreach ($line in $status) {
    if ($line.Length -lt 4) { throw 'Invalid Git status record.' }
    $path = $line.Substring(3)
    $state = $line.Substring(0,2)
    if ($expected.ContainsKey($path)) {
      if ($state -cne $expected[$path].state -or -not $seen.Add($path)) { throw 'Staged or duplicate source change.' }
    } elseif ($runtime.ContainsKey($path) -or $path -cin $active) {
      if ($state -cne '??') { throw 'Evidence must remain untracked and unstaged.' }
    } else { throw "Unexpected source or evidence path: $path" }
  }
  if ($seen.Count -ne $expected.Count) { throw 'Required source path is missing from the worktree.' }
  foreach ($entry in @($manifest.worktree) + @($manifest.assets)) {
    if ($entry.path -ceq 'docs/CP1-B2B-07D1_manifest.json') { continue }
    Assert-ActivityFingerprint $entry
  }
  git diff --check
  if ($LASTEXITCODE) { throw 'git diff --check failed.' }
}

function Invoke-ActivityProbe([string]$State) {
  Push-Location (Join-Path $workspace 'apps/api')
  try {
    $output = & node.exe --import tsx src/activity-qa.ts preflight $State 2>$null
    if ($LASTEXITCODE -or $output -isnot [string]) { throw 'Read-only Prisma migration, identity or residue probe failed.' }
    return ($output | ConvertFrom-Json)
  } finally { Pop-Location }
}

function Invoke-ActivityWorker($Job, [string]$Name, [string[]]$Arguments, [string]$Directory, [int]$TimeoutMs = 120000) {
  $log = Join-Path $runDirectory "$Name.log"
  $err = Join-Path $runDirectory "$Name.err"
  $process = Start-AcceptanceProcess $Job 'node.exe' $Arguments $Directory $log $err
  try {
    if (-not $process.WaitForExit($TimeoutMs)) { throw "Worker $Name exceeded its deadline." }
    $code = $process.ExitCode
    Write-ActivityEvent $Name @{ exit = $code }
    if ($code -ne 0) { throw "Worker $Name failed. Review the redacted run logs." }
  } finally { $process.Dispose() }
}

function Write-ActivityEvent([string]$Event, [hashtable]$Detail = @{}) {
  $record = @{ utc = [DateTime]::UtcNow.ToString('o'); runId = $runId; event = $Event; detail = $Detail }
  Add-Content -LiteralPath (Join-Path $runDirectory 'events.jsonl') -Value ($record | ConvertTo-Json -Depth 6 -Compress) -Encoding utf8
}

function Wait-ActivityServices($Job) {
  $deadline = [DateTime]::UtcNow.AddSeconds(60)
  do {
    $ready = $true
    foreach ($uri in 'http://127.0.0.1:4000/api/v1/healthz','http://127.0.0.1:5173') {
      try {
        $result = Invoke-WebRequest -Uri $uri -TimeoutSec 3 -SkipHttpErrorCheck
        if ([int]$result.StatusCode -ne 200) { $ready = $false }
      } catch { $ready = $false }
    }
    if ($ready) {
      Assert-AcceptanceListenersOwned $Job @(4000,5173)
      $members = @(Get-AcceptanceListeners @(4000,5173) | ForEach-Object {
        @{ port = $_.LocalPort; pid = $_.OwningProcess; jobOwned = $true }
      })
      Write-ActivityEvent 'listeners' @{ members = $members }
      return
    }
    Start-Sleep -Milliseconds 250
  } while ([DateTime]::UtcNow -lt $deadline)
  throw 'API/Web readiness failed.'
}

function Invoke-ActivityRun {
  if ($Mode -ne 'Preflight' -and -not $ConfirmReviewedCandidate) { throw 'Candidate review confirmation is required.' }
  if ($Mode -in 'PostgreSQLIntegration','Acceptance','Recover' -and -not $ConfirmSyntheticWrites) { throw 'Synthetic write approval is required.' }
  if ($Mode -eq 'Migration' -and -not $ConfirmMigration) { throw 'Migration approval is required.' }
  Assert-ActivityWorktree
  $script:docker = (Get-Command docker.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $env:DOCKER_CONTEXT = 'desktop-linux'
  $script:containerId = Get-QaContainerId
  Assert-NoAcceptanceListeners
  $script:password = Invoke-QaRead $containerId 'credential'
  $script:encodedPassword = [uri]::EscapeDataString($password)
  $script:qaUrl = "postgresql://novo_qa:$encodedPassword@127.0.0.1:15436/novo_test?schema=public"
  $env:DATABASE_URL = $qaUrl
  $env:E2E_DATABASE_URL = $qaUrl
  $env:NODE_ENV = 'test'
  $env:NOVO_ACTIVITY_QA_WRITE = $null
  $env:NOVO_ACTIVITY_QA_IDENTITY = $null
  $env:NOVO_ACTIVITY_QA_WRITERS_STOPPED = $null
  $env:NOVO_ACTIVITY_QA_CONTAINER_ID = $containerId
  if ($Mode -eq 'Recover') {
    if ($RecoveryRunId -cnotmatch '^[a-f0-9]{32}$') { throw 'Recovery requires the recorded run ID.' }
    $script:runId = $RecoveryRunId
    Assert-RecoveryJobClosed $runId
    $env:NOVO_E2E_RUN_ID = $runId
    $env:NOVO_ACTIVITY_QA_RECOVERY = $runId
    $probe = Invoke-ActivityProbe 'Applied'
  } else {
    $env:NOVO_ACTIVITY_QA_RECOVERY = $null
    $state = if ($Mode -eq 'Migration') { 'Absent' } elseif ($Mode -in 'PostgreSQLIntegration','Acceptance') { 'Applied' } else { $MigrationState }
    $probe = Invoke-ActivityProbe $state
  }
  $env:NOVO_ACTIVITY_QA_IDENTITY = $probe.identity | ConvertTo-Json -Compress
  if ($Mode -eq 'Recover') {
    $original = Get-Content -Raw -LiteralPath (Join-Path $workspace "work/activity-qa-$runId/run.json") | ConvertFrom-Json
    if ($original.runId -cne $runId -or $original.kind -cne 'activity-qa') { throw 'Recovery record identity mismatch.' }
    foreach ($field in 'database','role','schema','version','system','started') {
      if ($original.identity.$field -cne $probe.identity.$field) { throw 'Recorded database startup or identity changed; recovery refused.' }
    }
  }
  Write-Host "Read-only preflight passed. Migrations $($probe.migrations); migration012 $($probe.migration012); foreign fixture residue $($probe.syntheticResidue)."
  if ($Mode -eq 'Preflight') { return }
  $script:runDirectory = Join-Path $workspace "work/activity-qa-$runId"
  if ($Mode -ne 'Recover') {
    New-Item -ItemType Directory -Path $runDirectory -ErrorAction Stop | Out-Null
    @{ runId = $runId; kind = 'activity-qa'; mode = $Mode; identity = $probe.identity; sessionId = Get-AcceptanceSessionId } |
      ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $runDirectory 'run.json') -Encoding utf8
  } elseif (-not (Test-Path -LiteralPath (Join-Path $runDirectory 'run.json'))) { throw 'Recovery run record missing.' }
  Write-ActivityEvent 'preflight' @{ migration012 = $probe.migration012; residue = $probe.syntheticResidue }
  if ($Mode -eq 'Recover') { $script:recoveryArmed = $true; return }

  # The shared native job helper reads its immediate caller's local runId.
  $runId = $script:runId
  $env:NOVO_E2E_RUN_ID = $runId
  $script:job = New-AcceptanceJob
  if ($Mode -eq 'Migration') {
    Invoke-ActivityWorker $job 'migration' @('node_modules/prisma/build/index.js','migrate','deploy','--schema','prisma/schema.prisma') (Join-Path $workspace 'apps/api')
    $after = Invoke-ActivityProbe 'Applied'
    Write-ActivityEvent 'migration-applied' @{ migrations = $after.migrations }
    return
  }
  $env:NOVO_E2E_RUN_ID = $runId
  $env:NOVO_ACTIVITY_QA_WRITE = 'approved'
  $env:NOVO_ACTIVITY_QA_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
  $env:WEB_ORIGIN = 'http://localhost:5173'
  $env:UPLOAD_DIR = Join-Path $runDirectory 'uploads'
  $script:fixtureAttempted = $true
  Invoke-ActivityWorker $job 'fixture-setup' @('--import','tsx','src/activity-qa.ts','setup') (Join-Path $workspace 'apps/api')
  if ($Mode -eq 'PostgreSQLIntegration') {
    $raw = Join-Path $runDirectory 'integration.vitest.json'
    Invoke-ActivityWorker $job 'integration' @('node_modules/vitest/vitest.mjs','run','src/activity-qa.integration.test.ts',
      '--reporter=json','--outputFile',$raw) (Join-Path $workspace 'apps/api')
    $safe = Protect-Line ([IO.File]::ReadAllText($raw))
    $safe = $safe.Replace($env:NOVO_ACTIVITY_QA_PASSWORD,'[redacted synthetic password]')
    [IO.File]::WriteAllText($raw,$safe,[Text.UTF8Encoding]::new($false))
    $result = Assert-ActivityIntegrationResult $raw $runId (Join-Path $workspace 'apps/api/src/activity-qa.integration.test.ts')
    Write-ActivityJson (Join-Path $runDirectory 'integration-result.json') $result
    Write-ActivityEvent 'integration-validated' @{ executed = 5; passed = 5; skipped = 0; browser = 'NOT RUN' }
    return
  }
  $env:PORT = '4000'
  $env:ML_SERVICE_URL = 'http://127.0.0.1:8016'
  $env:VITE_API_URL = 'http://localhost:4000/api/v1'
  $env:NOVO_E2E_WEB_URL = 'http://localhost:5173'
  $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $env:LOCALAPPDATA 'ms-playwright'
  Invoke-ActivityWorker $job 'integration' @('node_modules/vitest/vitest.mjs','run','src/activity-qa.integration.test.ts') (Join-Path $workspace 'apps/api')
  $script:apiProcess = Start-AcceptanceProcess $job 'node.exe' @('--import','tsx','src/server.ts') (Join-Path $workspace 'apps/api') (Join-Path $runDirectory 'api.log') (Join-Path $runDirectory 'api.err')
  $script:webProcess = Start-AcceptanceProcess $job 'node.exe' @('node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5173','--strictPort') (Join-Path $workspace 'apps/web') (Join-Path $runDirectory 'web.log') (Join-Path $runDirectory 'web.err')
  Wait-ActivityServices $job
  Invoke-ActivityWorker $job 'playwright' @('node_modules/@playwright/test/cli.js','test','e2e/activity-history.qa.spec.ts','--retries=0','--fail-on-flaky-tests','--reporter=list') $workspace
}

function Finish-ActivityRun {
  $stopped = $false
  if ($script:job) {
    try { Stop-AcceptanceJob $script:job; $stopped = $true }
    catch {
      $failures.Add('Process teardown failed.')
      try { Confirm-AcceptanceJobEmpty $script:job; $stopped = $true } catch { $failures.Add('Writer shutdown could not be verified.') }
    } finally {
      try { Close-AcceptanceJob $script:job } catch { $failures.Add('Job handle close failed.') }
    }
  } elseif ($recoveryArmed) {
    try { Assert-RecoveryJobClosed $runId; $stopped = $true } catch { $failures.Add('Recorded writers may still be running.') }
  }
  if ($fixtureAttempted -or $recoveryArmed) {
    if ($stopped) {
      try {
        $env:NOVO_ACTIVITY_QA_WRITE = 'approved'
        $env:NOVO_E2E_RUN_ID = $runId
        $env:NOVO_ACTIVITY_QA_WRITERS_STOPPED = $runId
        Assert-RecoveryJobClosed $runId
        $recoveryJob = New-ActivityRecoveryJob $runId
        try { Invoke-ActivityWorker $recoveryJob 'fixture-recovery' @('--import','tsx','src/activity-qa.ts','recover') (Join-Path $workspace 'apps/api') }
        finally {
          try { Stop-AcceptanceJob $recoveryJob } finally { Close-AcceptanceJob $recoveryJob }
        }
        Write-ActivityEvent 'recovery' @{ status = 'PASS' }
      } catch { $failures.Add('Fixture recovery failed; preserve run evidence for reviewed recovery.') }
    } else { $failures.Add('Fixture recovery deferred because writer shutdown was not proved.') }
  }
  if ($fixtureAttempted -or $script:job -or $recoveryArmed) {
    try {
      if ((Get-QaContainerId) -cne $containerId) { throw 'Container changed.' }
      $env:NOVO_ACTIVITY_QA_RECOVERY = $null
      $post = Invoke-ActivityProbe 'Applied'
      Write-ActivityEvent 'postcheck-database' @{ residue = $post.syntheticResidue; migrations = $post.migrations }
    } catch { $failures.Add('Post-run read-only identity/residue verification failed.') }
    try {
      Wait-AcceptancePortsReleased $ports $runId
      Write-ActivityEvent 'postcheck-listeners' @{ portsFree = $ports }
    } catch { $failures.Add('Post-run acceptance listeners remain or could not be inspected.') }
    try { Assert-ActivityWorktree } catch { $failures.Add('Post-run worktree verification failed.') }
  }
}

function New-ActivityRecoveryJob([string]$RunId) {
  return [NovoAcceptanceNativeJob]::Create("Local\NovoActivityRecovery-$RunId")
}

function Write-ActivityJson([string]$Path, $Value) {
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($Value | ConvertTo-Json -Depth 10) + [Environment]::NewLine)
  $stream = [IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
}

function Write-ActivityEvidenceManifest {
  $allowed = @(Assert-ActivityEvidenceRun $runId 'PostgreSQLIntegration')
  $entries = @(Get-ChildItem -LiteralPath $runDirectory -File | Where-Object Name -CNE 'evidence-manifest.json' | Sort-Object Name | ForEach-Object {
    $relative = "work/activity-qa-$runId/$($_.Name)"
    if ($relative -cnotin $allowed) { throw 'Unknown evidence output.' }
    @{ path=$relative; runId=$runId; bytes=$_.Length; sha256=(Get-FileHash -LiteralPath $_.FullName).Hash }
  })
  Write-ActivityJson (Join-Path $runDirectory 'evidence-manifest.json') @{
    runId=$runId; mode=$Mode; files=$entries; utc=[DateTime]::UtcNow.ToString('o')
    provenance=@{ recordSha256=(Get-FileHash -LiteralPath (Join-Path $runDirectory 'run.json')).Hash
      jobMarkerSha256=(Get-FileHash -LiteralPath (Join-Path $workspace "work/e2e-job-$runId.log")).Hash }
  }
}

# Definitions above can be parsed into an isolated mock harness without running the entry point.
$failures = [Collections.Generic.List[string]]::new()
$previous = @{}
$password = $null
$encodedPassword = $null
$qaUrl = $null
$docker = $null
$containerId = $null
$job = $null
$apiProcess = $null
$webProcess = $null
$fixtureAttempted = $false
$recoveryArmed = $false
$runId = [guid]::NewGuid().ToString('N')
$runDirectory = $null
foreach ($name in @('DOCKER_CONTEXT','DATABASE_URL','E2E_DATABASE_URL','NODE_ENV','NOVO_E2E_RUN_ID',
  'NOVO_ACTIVITY_QA_WRITE','NOVO_ACTIVITY_QA_IDENTITY','NOVO_ACTIVITY_QA_CONTAINER_ID',
  'NOVO_ACTIVITY_QA_PASSWORD','NOVO_ACTIVITY_QA_WRITERS_STOPPED','NOVO_ACTIVITY_QA_RECOVERY',
  'PORT','WEB_ORIGIN','VITE_API_URL','NOVO_E2E_WEB_URL','PLAYWRIGHT_BROWSERS_PATH','UPLOAD_DIR','ML_SERVICE_URL')) {
  $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process')
}
Push-Location -LiteralPath $workspace
try {
  # Verify the helper before loading its process-control functions.
  Assert-ActivityWorktree
  . (Join-Path $PSScriptRoot 'acceptance-preflight.ps1')
  . (Join-Path $PSScriptRoot 'assert-activity-integration-result.ps1')
  Invoke-ActivityRun
} catch {
  $failures.Add((Protect-Line $_.Exception.Message))
} finally {
  try {
    try { Finish-ActivityRun } catch { $failures.Add('Final cleanup encountered an additional failure.') }
    foreach ($process in @($apiProcess,$webProcess)) {
      if ($null -ne $process) {
        try { $process.Dispose() } catch { $failures.Add('Process handle disposal failed.') }
      }
    }
    if ($runDirectory -and (Test-Path -LiteralPath $runDirectory)) {
      foreach ($file in @(Get-ChildItem -LiteralPath $runDirectory -File | Where-Object { $_.Extension -in '.log','.err' -or $_.Name -ceq 'integration.vitest.json' })) {
        try {
          $safe = Protect-Line ([IO.File]::ReadAllText($file.FullName))
          if ($env:NOVO_ACTIVITY_QA_PASSWORD) { $safe = $safe.Replace($env:NOVO_ACTIVITY_QA_PASSWORD,'[redacted synthetic password]') }
          [IO.File]::WriteAllText($file.FullName,$safe,[Text.UTF8Encoding]::new($false))
        } catch { $failures.Add('Run log redaction failed.') }
      }
      try { Write-ActivityEvent 'result' @{ mode = $Mode; passed = ($failures.Count -eq 0); errors = $failures.ToArray() } }
      catch { $failures.Add('Result evidence write failed.') }
      if ($Mode -eq 'PostgreSQLIntegration') {
        try { Write-ActivityEvidenceManifest }
        catch {
          $failures.Add('Evidence manifest creation failed.')
          try { Write-ActivityEvent 'result' @{ mode=$Mode; passed=$false; errors=$failures.ToArray() } } catch {}
        }
      }
    }
  } finally {
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
    Remove-Variable password,encodedPassword,qaUrl -ErrorAction SilentlyContinue
    Pop-Location
  }
}
if ($failures.Count) {
  foreach ($failure in $failures) { [Console]::Error.WriteLine($failure) }
  exit 1
}
Write-Host "ACTIVITY QA $Mode PASS"
exit 0
