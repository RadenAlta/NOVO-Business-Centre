[CmdletBinding()]
param([ValidateSet('Preflight','ActivityBrowser')][string]$Mode='Preflight',[switch]$ConfirmReviewedCandidate,[switch]$ConfirmSyntheticWrites)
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


function Assert-BrowserPrivateDirectory([string]$Path) {
  $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  if(-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe private diagnostic directory'}
  $current=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $system=[Security.Principal.SecurityIdentifier]::new('S-1-5-18')
  $acl=Get-Acl -LiteralPath $Path
  if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -cne $current.Value){throw 'Private diagnostics owner or inheritance mismatch'}
  $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
  if($rules.Count -ne 2){throw 'Unexpected private diagnostics grants'}
  foreach($rule in $rules) {
    if($rule.IdentityReference.Value -cnotin @($current.Value,$system.Value) -or $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
       ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -ne [Security.AccessControl.FileSystemRights]::FullControl){throw 'Private diagnostics permissions mismatch'}
  }
}
function New-BrowserPrivateDirectory([string]$RunId,[string]$BaseDirectory=(Join-Path $env:LOCALAPPDATA 'NOVO/qa-diagnostics')) {
  if($RunId -cnotmatch '^[a-f0-9]{32}$'){throw 'Invalid private diagnostics run'}
  $base=[IO.Path]::GetFullPath($BaseDirectory)
  $cursor=[IO.DirectoryInfo]::new($base)
  while($null -ne $cursor) {
    if($cursor.Exists -and ($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Private diagnostics reparse ancestor'}
    $cursor=$cursor.Parent
  }
  New-Item -ItemType Directory -Path $base -Force | Out-Null
  $target=Join-Path $base $RunId
  if(Test-Path -LiteralPath $target){throw 'Private diagnostics run already exists'}
  New-Item -ItemType Directory -Path $target -ErrorAction Stop | Out-Null
  $current=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl=[Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($current);$acl.SetAccessRuleProtection($true,$false)
  $inherit=[Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
  foreach($sid in @($current,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::FullControl,$inherit,[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow))
  }
  Set-Acl -LiteralPath $target -AclObject $acl
  Assert-BrowserPrivateDirectory $target
  return $target
}


function Get-BrowserArtifactPaths([string]$RunId) {
  if ($RunId -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid browser evidence run.' }
  $root = Join-Path $workspace "work/activity-qa-$RunId/browser-artifacts"
  if (-not (Test-Path -LiteralPath $root)) { return @() }
  $pending = [Collections.Generic.Queue[string]]::new(); $pending.Enqueue($root)
  $files = [Collections.Generic.List[string]]::new()
  while ($pending.Count) {
    $directory = $pending.Dequeue()
    $item = Get-Item -LiteralPath $directory -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Browser artifact reparse point.' }
    foreach ($child in @(Get-ChildItem -LiteralPath $directory -Force)) {
      if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Browser artifact reparse point.' }
      if ($child.PSIsContainer) { $pending.Enqueue($child.FullName); continue }
      if ($child.Extension -cnotin @('.json','.png') -or $child.Name -cnotmatch '^[a-zA-Z0-9_.-]+$') { throw 'Unapproved browser artifact type.' }
      $relative = [IO.Path]::GetRelativePath((Join-Path $workspace "work/activity-qa-$RunId"),$child.FullName).Replace('\','/')
      if (-not $relative.StartsWith('browser-artifacts/',[StringComparison]::Ordinal)) { throw 'Browser artifact escape.' }
      $files.Add($relative)
    }
  }
  return $files.ToArray()
}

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
    'ActivityBrowser' { @('run.json','events.jsonl','fixture-setup.log','fixture-setup.err','browser-discovery.log','browser-discovery.err','browser-discovery.json','browser-discovery-validation.log','browser-discovery-validation.err','browser-discovery-result.json','browser.log','browser.err','browser.json','browser-validation.log','browser-validation.err','browser-result.json','api.log','api.err','web.log','web.err','fixture-recovery.log','fixture-recovery.err','evidence-manifest.json') + @(Get-BrowserArtifactPaths $RunId) }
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
  $directory = Join-Path $workspace "work/activity-qa-$RunId"
  $candidateRecord=Get-Content -Raw -LiteralPath (Join-Path $directory 'run.json') | ConvertFrom-Json
  if($null -ne $candidateRecord.PSObject.Properties['protocol'] -and $candidateRecord.protocol -eq 2){
    $marker=Join-Path $workspace "work/e2e-job-$RunId.log"
    if((Get-Content -Raw -LiteralPath $marker).Trim() -cne "$RunId|$($candidateRecord.sessionId)"){throw 'Protocol job marker mismatch'}
    return @(Assert-ProtocolEvidence $RunId -Active:($RunId -ceq $script:runId))
  }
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
      if ($RunMode -ceq 'ActivityBrowser' -and $file.Name -ceq 'browser-artifacts') { @(Get-BrowserArtifactPaths $RunId) | Out-Null; continue }
      if ($RunMode -cin @('Acceptance','PostgreSQLIntegration','ActivityBrowser') -and $file.Name -ceq 'uploads' -and
          @(Get-ChildItem -LiteralPath $file.FullName -Force).Count -eq 0) { continue }
      throw 'Unexpected evidence subdirectory.'
    }
    $relative = "work/activity-qa-$RunId/$($file.Name)"
    if ($relative -cnotin $allowed) { throw 'Unexpected evidence filename.' }
  }
  $events = @(Get-Content -LiteralPath (Join-Path $directory 'events.jsonl') | Where-Object { $_.Length -gt 0 })
  if (-not $events.Count) { throw 'Missing operator event provenance.' }
  $eventNames = @('preflight','migration','migration-applied','postcheck-database','postcheck-listeners','result',
    'fixture-setup','integration','playwright','listeners','recovery','fixture-recovery','integration-validated','browser','browser-discovery','browser-discovery-validation','browser-validation','browser-validated')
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
  $manifestPath = Join-Path $workspace 'docs/CP1-B2B-07E2E_manifest.json'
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
    $allowed = if($null -ne $record.PSObject.Properties['archiveContract'] -and $record.archiveContract -ceq 'exact-immutable-archive') { @(Assert-ArchivedBrowserEvidence $record) } else { @(Assert-ActivityEvidenceRun $record.runId $record.mode) }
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
    if ($entry.path -ceq 'docs/CP1-B2B-07E2E_manifest.json') { continue }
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

function Invoke-ActivityWorker($Job,[string]$Name,[string[]]$Arguments,[string]$Directory,[int]$TimeoutMs=120000) {
  $log=Register-ActivityOutput "$Name.log" 'supervisor-stream'
  $err=Register-ActivityOutput "$Name.err" 'supervisor-stream'
  $process=Start-AcceptanceProcess $Job 'node.exe' $Arguments $Directory $log $err
  try {
    if(-not $process.WaitForExit($TimeoutMs)){
      $failures.Add('worker-deadline')
      Write-ActivityEvent $Name @{status='deadline';counts='UNKNOWN'}
      throw 'Worker deadline; private diagnostics retained'
    }
    Write-ActivityEvent $Name @{exit=$process.ExitCode}
    if($process.ExitCode -ne 0){$failures.Add('worker-failure');throw 'Worker failed; private diagnostics retained'}
  } finally {$process.Dispose()}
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

function Finish-ActivityRun {
  $stopped = $false
  if ($script:job) {
    try { Stop-AcceptanceJob $script:job; $stopped = $true }
    catch {
      $failures.Add('cleanup-failure')
      try { Confirm-AcceptanceJobEmpty $script:job; $stopped = $true } catch { $failures.Add('writers-active') }
    } finally {
      try { Close-AcceptanceJob $script:job } catch { $failures.Add('cleanup-failure') }
    }
  } elseif ($recoveryArmed) {
    try { Assert-RecoveryJobClosed $runId; $stopped = $true } catch { $failures.Add('writers-active') }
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
          try { Stop-AcceptanceJob $recoveryJob }
          finally {
            try { Confirm-AcceptanceJobEmpty $recoveryJob } catch { $stopped=$false; $failures.Add('writers-active') }
            Close-AcceptanceJob $recoveryJob
          }
        }
        Write-ActivityEvent 'recovery' @{ status = 'PASS' }
      } catch { $failures.Add('cleanup-failure') }
    } else { $failures.Add('writers-active') }
  }
  $script:writersStopped=$stopped
  if ($fixtureAttempted -or $script:job -or $recoveryArmed) {
    try {
      if ((Get-QaContainerId) -cne $containerId) { throw 'Container changed.' }
      $env:NOVO_ACTIVITY_QA_RECOVERY = $null
      $post = Invoke-ActivityProbe 'Applied'
      Write-ActivityEvent 'postcheck-database' @{ residue = $post.syntheticResidue; migrations = $post.migrations }
    } catch { $failures.Add('postcheck-failure') }
    try {
      Wait-AcceptancePortsReleased $ports $runId
      Write-ActivityEvent 'postcheck-listeners' @{ portsFree = $ports }
    } catch { $failures.Add('postcheck-failure') }
    try { Assert-ActivityWorktree } catch { $failures.Add('worktree-failure') }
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

function Register-ActivityOutput([string]$Name,[string]$Source) {
  if ($Name -cnotmatch '^[a-z][a-z0-9.-]+$' -or $Source -cnotin @('supervisor-stream','reporter-json','validator-json')) { throw 'Invalid planned output' }
  if (@($script:outputPlan | Where-Object path -CEQ $Name).Count) { throw 'Duplicate output writer' }
  $script:outputPlan.Add(@{path=$Name;source=$Source;runId=$runId})
  return Join-Path $script:rawDirectory $Name
}
function Assert-PrivateTree([string]$Root) {
  Assert-BrowserPrivateDirectory $Root
  foreach($item in @(Get-ChildItem -LiteralPath $Root -Recurse -Force)) {
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Private artifact reparse point'}
    $acl=Get-Acl -LiteralPath $item.FullName
    $sids=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | ForEach-Object {$_.IdentityReference.Value})
    $current=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if(@($sids | Where-Object {$_ -cnotin @($current,'S-1-5-18')}).Count){throw 'Private artifact permissions widened'}
  }
}
function Assert-ProtocolEvidence([string]$RunId,[switch]$Active) {
  $public=Join-Path $workspace "work/activity-qa-$RunId"
  $private=Join-Path (Join-Path $env:LOCALAPPDATA 'NOVO/qa-diagnostics') $RunId
  foreach($path in @((Join-Path $workspace 'work'),$public,(Join-Path $workspace "work/e2e-job-$RunId.log"))){
    $item=Get-Item -LiteralPath $path -Force -ErrorAction Stop
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Protocol evidence reparse'}
  }
  Assert-PrivateTree $private
  $verb=if($Active){'active-paths'}else{'paths'}
  $names=& node.exe (Join-Path $PSScriptRoot 'browser-evidence.mjs') $verb $private $public $RunId 2>$null
  if($LASTEXITCODE -or $names -isnot [string]){throw 'Protocol evidence validation failed'}
  return @($names | ConvertFrom-Json | ForEach-Object {"work/activity-qa-$RunId/$_"})
}
function Assert-ArchivedBrowserEvidence($Record) {
  if($Record.runId -cnotmatch '^[a-f0-9]{32}$' -or $Record.mode -cne 'ActivityBrowser'){throw 'Invalid archived run'}
  $root=Join-Path $workspace "work/activity-qa-$($Record.runId)"
  $expected=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach($entry in $Record.files){
    if(-not $entry.path.StartsWith("work/activity-qa-$($Record.runId)/",[StringComparison]::Ordinal) -or $entry.path.Contains('..') -or -not $expected.Add($entry.path)){throw 'Invalid archived path'}
    Assert-ActivityFingerprint $entry
  }
  foreach($file in @(Get-ChildItem -LiteralPath $root -Recurse -Force)){
    if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Archived evidence reparse'}
    if(-not $file.PSIsContainer -and -not $expected.Contains([IO.Path]::GetRelativePath($workspace,$file.FullName).Replace('\','/'))){throw 'Unregistered historical evidence'}
  }
  return @($Record.files | ForEach-Object path)
}
function Complete-ActivityEvidence {
  if(-not $runDirectory -or -not (Test-Path -LiteralPath $runDirectory)){return}
  try {
    if(-not $script:writersStopped){throw 'Writers not stopped'}
    Assert-PrivateTree $script:rawDirectory
    Write-ActivityEvent 'execution-complete' @{errors=$failures.Count;counts='UNKNOWN'}
    Write-ActivityJson (Join-Path $script:rawDirectory 'plan.json') @($script:outputPlan.ToArray())
    Write-ActivityJson (Join-Path $script:rawDirectory 'errors.json') @($failures.ToArray())
    $result=& node.exe (Join-Path $PSScriptRoot 'browser-evidence.mjs') seal $script:rawDirectory $runDirectory $runId `
      (Join-Path $script:rawDirectory 'plan.json') (Join-Path $workspace 'e2e/activity-browser.07e1.inventory.json') (Join-Path $script:rawDirectory 'errors.json') 2>$null
    $code=$LASTEXITCODE
    if($code){$failures.Add('manifest-failure')}
    try { Assert-ActivityWorktree } catch { $failures.Add('worktree-failure') }
    $finalCodes='codes:'+ (ConvertTo-Json -InputObject @($failures.ToArray()) -Compress)
    $result=& node.exe (Join-Path $PSScriptRoot 'browser-evidence.mjs') finish $script:rawDirectory $runDirectory $runId `
      (Join-Path $script:rawDirectory 'plan.json') (Join-Path $workspace 'e2e/activity-browser.07e1.inventory.json') $finalCodes 2>$null
    if($LASTEXITCODE){
      $terminal=Join-Path $runDirectory 'final-status.json'
      if(Test-Path -LiteralPath $terminal){
        $status=Get-Content -Raw -LiteralPath $terminal | ConvertFrom-Json
        if($status.passed -ne $false){throw 'Terminal status conflicts with exit'}
        foreach($code in $status.errors){if(-not $failures.Contains($code)){$failures.Add($code)}}
      }else{$failures.Add('evidence-gap')}
    }
  } catch {
    $failures.Add('evidence-gap')
    # Do not read/modify files while unverified writers may be active. Absence of terminal result is INCOMPLETE, never PASS.
    if($script:writersStopped -and -not (Test-Path -LiteralPath (Join-Path $runDirectory 'final-status.json'))){
      Write-ActivityJson (Join-Path $runDirectory 'final-status.json') @{
        protocol=2;runId=$runId;event='final-status';passed=$false;errors=@($failures.ToArray());manifestSha256=$null
        counts=@{verified=$false;started='UNKNOWN';passed='UNKNOWN';failed='UNKNOWN';skipped='UNKNOWN';incomplete='UNKNOWN'}
      }
    }
  }
}

function Invoke-ActivityRun {
  if ($Mode -ceq 'ActivityBrowser' -and (-not $ConfirmReviewedCandidate -or -not $ConfirmSyntheticWrites)) { throw 'Reviewed candidate and synthetic write approvals are required.' }
  Assert-ActivityWorktree
  $env:DEBUG = $null; $env:PWDEBUG = $null; $env:NODE_DEBUG = $null; $env:DEBUG_COLORS = $null;
  $env:NODE_OPTIONS = $null; $env:NODE_PATH = $null
  $script:docker = (Get-Command docker.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $env:DOCKER_CONTEXT = 'desktop-linux'
  $script:containerId = Get-QaContainerId
  Assert-NoAcceptanceListeners
  $script:password = Invoke-QaRead $containerId 'credential'
  $script:encodedPassword = [uri]::EscapeDataString($password)
  $script:qaUrl = "postgresql://novo_qa:$encodedPassword@127.0.0.1:15436/novo_test?schema=public"
  $env:DATABASE_URL = $qaUrl; $env:E2E_DATABASE_URL = $qaUrl; $env:NODE_ENV = 'test'
  $env:NOVO_ACTIVITY_QA_CONTAINER_ID = $containerId
  $env:NOVO_ACTIVITY_QA_WRITE = $null; $env:NOVO_ACTIVITY_BROWSER_WRITE = $null
  $env:NOVO_ACTIVITY_QA_IDENTITY = $null; $env:NOVO_ACTIVITY_QA_RECOVERY = $null
  $probe = Invoke-ActivityProbe 'Applied'
  if ($probe.migrations -ne 12 -or $probe.migration012 -cne 'Applied' -or $probe.syntheticResidue -ne 0) { throw 'Applied migration or clean fixture preflight failed.' }
  $env:NOVO_ACTIVITY_QA_IDENTITY = $probe.identity | ConvertTo-Json -Compress
  if ($Mode -ceq 'Preflight') { return }
  $script:rawDirectory=New-BrowserPrivateDirectory $runId
  Write-ActivityJson (Join-Path $script:rawDirectory 'owner.json') @{protocol=2;runId=$runId;sessionId=Get-AcceptanceSessionId}
  $script:runDirectory = Join-Path $workspace "work/activity-qa-$runId"
  New-Item -ItemType Directory -Path $runDirectory -ErrorAction Stop | Out-Null
  Write-ActivityJson (Join-Path $runDirectory 'run.json') @{
    protocol=2;runId=$runId;kind='activity-qa';mode='ActivityBrowser';identity=$probe.identity;sessionId=Get-AcceptanceSessionId
  }
  Write-ActivityEvent 'preflight' @{migration012='Applied';residue=0}
  $runId = $script:runId
  $env:NOVO_E2E_RUN_ID = $runId
  $script:job = New-AcceptanceJob
  $env:NOVO_BROWSER_RAW_ROOT = $script:rawDirectory
  $env:NOVO_BROWSER_PHASE = 'discovery'
  $env:PLAYWRIGHT_JSON_OUTPUT_FILE = Register-ActivityOutput 'browser-discovery.json' 'reporter-json'
  $null=Register-ActivityOutput 'browser.json' 'reporter-json'
  $null=Register-ActivityOutput 'browser-discovery-result.json' 'validator-json'
  $null=Register-ActivityOutput 'browser-result.json' 'validator-json'
  $env:PLAYWRIGHT_JSON_OUTPUT_NAME = $null; $env:PLAYWRIGHT_JSON_OUTPUT_DIR = $null
  $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $env:LOCALAPPDATA 'ms-playwright'
  $config = 'playwright.activity.07e1.config.ts'
  $inventory = Join-Path $workspace 'e2e/activity-browser.07e1.inventory.json'
  Invoke-ActivityWorker $job 'browser-discovery' @('node_modules/@playwright/test/cli.js','test','--config',$config,'--list') $workspace
  Invoke-ActivityWorker $job 'browser-discovery-validation' @('scripts/activity-browser-result.mjs','discovery',
    (Join-Path $script:rawDirectory 'browser-discovery.json'),$inventory,(Join-Path $script:rawDirectory 'browser-discovery-result.json')) $workspace
  $env:NOVO_ACTIVITY_QA_WRITE = 'approved'; $env:NOVO_ACTIVITY_BROWSER_WRITE = 'approved'
  $env:NOVO_ACTIVITY_QA_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
  $env:WEB_ORIGIN='http://localhost:5173'; $env:PORT='4000'
  $env:VITE_API_URL='http://localhost:4000/api/v1'
  $env:NOVO_E2E_WEB_URL='http://localhost:5173'
  $env:ML_SERVICE_URL='http://127.0.0.1:8016'
  $env:UPLOAD_DIR=Join-Path $runDirectory 'uploads'
  $script:fixtureAttempted = $true
  Invoke-ActivityWorker $job 'fixture-setup' @('--import','tsx','src/activity-qa.ts','setup') (Join-Path $workspace 'apps/api')
  $script:apiProcess = Start-AcceptanceProcess $job 'node.exe' @('--import','tsx','src/server.ts') (Join-Path $workspace 'apps/api') (Register-ActivityOutput 'api.log' 'supervisor-stream') (Register-ActivityOutput 'api.err' 'supervisor-stream')
  $script:webProcess = Start-AcceptanceProcess $job 'node.exe' @('node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5173','--strictPort') (Join-Path $workspace 'apps/web') (Register-ActivityOutput 'web.log' 'supervisor-stream') (Register-ActivityOutput 'web.err' 'supervisor-stream')
  Wait-ActivityServices $job
  $env:NOVO_BROWSER_PHASE='execution'
  $env:PLAYWRIGHT_JSON_OUTPUT_FILE=Join-Path $script:rawDirectory 'browser.json'
  Invoke-ActivityWorker $job 'browser' @('node_modules/@playwright/test/cli.js','test','--config',$config,'--retries=0','--fail-on-flaky-tests') $workspace 600000
  Invoke-ActivityWorker $job 'browser-validation' @('scripts/activity-browser-result.mjs','result',
    (Join-Path $script:rawDirectory 'browser.json'),$inventory,(Join-Path $script:rawDirectory 'browser-result.json')) $workspace
  Write-ActivityEvent 'browser-validated' @{executed=24;passed=24;skipped=0;integration='NOT RUN'}
}


# Definitions above can be parsed into an isolated mock harness without running the entry point.
$outputPlan=[Collections.Generic.List[object]]::new()
$rawDirectory=$null
$writersStopped=$false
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
foreach ($name in @('DEBUG','PWDEBUG','NODE_DEBUG','DEBUG_COLORS','NOVO_BROWSER_RAW_ROOT','NOVO_BROWSER_PHASE','DOCKER_CONTEXT','DATABASE_URL','E2E_DATABASE_URL','NODE_ENV','NOVO_E2E_RUN_ID',
  'NODE_OPTIONS','NODE_PATH','PLAYWRIGHT_JSON_OUTPUT_FILE','PLAYWRIGHT_JSON_OUTPUT_NAME','PLAYWRIGHT_JSON_OUTPUT_DIR',
  'NOVO_ACTIVITY_QA_WRITE','NOVO_ACTIVITY_BROWSER_WRITE','NOVO_ACTIVITY_QA_IDENTITY','NOVO_ACTIVITY_QA_CONTAINER_ID',
  'NOVO_ACTIVITY_QA_PASSWORD','NOVO_ACTIVITY_QA_WRITERS_STOPPED','NOVO_ACTIVITY_QA_RECOVERY',
  'PORT','WEB_ORIGIN','VITE_API_URL','NOVO_E2E_WEB_URL','PLAYWRIGHT_BROWSERS_PATH','UPLOAD_DIR','ML_SERVICE_URL')) {
  $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process')
}
Push-Location -LiteralPath $workspace
try {
  # Verify the helper before loading its process-control functions.
  Assert-ActivityWorktree
  . (Join-Path $PSScriptRoot 'acceptance-preflight.ps1')
  Invoke-ActivityRun
} catch {
  $failures.Add('run-failure')
} finally {
  try {
    try { Finish-ActivityRun } catch { $failures.Add('cleanup-failure') }
    foreach ($process in @($apiProcess,$webProcess)) {
      if ($null -ne $process) {
        try { $process.Dispose() } catch { $failures.Add('cleanup-failure') }
      }
    }
    Complete-ActivityEvidence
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
