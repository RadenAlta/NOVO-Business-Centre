$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'prepare-activity-qa.ps1')
$marker = '# Definitions above can be parsed into an isolated mock harness without running the entry point.'
$split = $source.IndexOf($marker)
if ($split -lt 0) { throw 'Missing operator definition boundary.' }
$definition = [ScriptBlock]::Create($source.Substring(0,$split).Replace(
  '$workspace = Split-Path $PSScriptRoot -Parent', '$workspace = [IO.Path]::GetTempPath()'))
$allNames = @('DOCKER_CONTEXT','DATABASE_URL','E2E_DATABASE_URL','NODE_ENV','NOVO_E2E_RUN_ID',
  'NOVO_ACTIVITY_QA_WRITE','NOVO_ACTIVITY_QA_IDENTITY','NOVO_ACTIVITY_QA_CONTAINER_ID',
  'NOVO_ACTIVITY_QA_PASSWORD','NOVO_ACTIVITY_QA_WRITERS_STOPPED','NOVO_ACTIVITY_QA_RECOVERY',
  'PORT','WEB_ORIGIN','VITE_API_URL','NOVO_E2E_WEB_URL','PLAYWRIGHT_BROWSERS_PATH','UPLOAD_DIR','ML_SERVICE_URL')
$snapshot = @{}
foreach ($name in $allNames) { $snapshot[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
$oldLocation = Get-Location
. (Join-Path $PSScriptRoot 'assert-activity-integration-result.ps1')
try {
  foreach ($case in 'preflight','acceptance','missing-approval','missing-review','identity','hash',
    'setup-failure','integration-failure','browser-failure','stop-failure','writers-unverified','recovery-failure','postcheck-failure','migration','migration-failure','post-migration-failure','recover','recover-changed',
    'pg-pass','pg-no-confirm','pg-no-review','pg-identity','pg-no-migration','pg-runner-failure','pg-zero','pg-skipped',
    'pg-partial','pg-todo','pg-failed','pg-wrong-name','pg-fixture-failure','pg-cleanup-failure') {
    . $definition
    $Mode = if ($case -like 'pg-*') { 'PostgreSQLIntegration' } elseif ($case -eq 'preflight') { 'Preflight' } elseif ($case -in 'migration','migration-failure','post-migration-failure') { 'Migration' } elseif ($case -like 'recover*' -and $case -ne 'recovery-failure') { 'Recover' } else { 'Acceptance' }
    $ConfirmReviewedCandidate = $case -notin 'missing-review','pg-no-review'
    $ConfirmSyntheticWrites = $case -notin 'missing-approval','pg-no-confirm'
    $ConfirmMigration = $Mode -eq 'Migration'
    $MigrationState = 'Absent'
    $script:case = $case
    $script:workspace = Join-Path ([IO.Path]::GetTempPath()) ('novo-07b-mock-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path (Join-Path $workspace 'work'),(Join-Path $workspace 'apps/api') -Force | Out-Null
    $script:runId = [guid]::NewGuid().ToString('N')
    $RecoveryRunId = $runId
    $script:runDirectory = $null
    $script:fixtureAttempted = $false
    $script:recoveryArmed = $false
    $script:job = $null
    $script:apiProcess = $null
    $script:webProcess = $null
    $script:containerId = $null
    $script:password = $null
    $script:encodedPassword = $null
    $script:qaUrl = $null
    $script:failures = [Collections.Generic.List[string]]::new()
    $script:calls = [Collections.Generic.List[string]]::new()
    $script:dummyIdentity = @{ database='novo_test'; role='novo_qa'; schema='public'; version='170012'; system='dummy'; started='1' }
    if ($Mode -eq 'Recover') {
      $recordDirectory = Join-Path $workspace "work/activity-qa-$runId"
      New-Item -ItemType Directory -Path $recordDirectory | Out-Null
      $recordIdentity = $dummyIdentity.Clone()
      if ($case -eq 'recover-changed') { $recordIdentity.started = 'old' }
      @{ runId=$runId; kind='activity-qa'; identity=$recordIdentity } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $recordDirectory 'run.json')
    }
    function Assert-ActivityWorktree { $calls.Add('hash'); if ($case -eq 'hash') { throw 'dummy hash mismatch' } }
    function Get-QaContainerId { 'c' * 64 }
    function Assert-NoAcceptanceListeners { $calls.Add('ports-before') }
    function Invoke-QaRead { param($ContainerId,$Mode) 'SYNTHETIC-SECRET with spaces' }
    function Invoke-ActivityProbe {
      param($State)
      $calls.Add('probe-' + $State)
      if ($case -in 'identity','pg-identity') { throw 'dummy identity mismatch' }
      if ($case -eq 'pg-no-migration') { throw 'dummy migration not applied' }
      if ($case -eq 'post-migration-failure' -and $State -eq 'Applied') { throw 'dummy post-migration validation failure' }
      return [pscustomobject]@{ identity = [pscustomobject]$dummyIdentity; migrations = 12; migration012 = $State; syntheticResidue = 0 }
    }
    function Get-AcceptanceSessionId { 3 }
    function New-AcceptanceJob {
      if ((Get-Variable -Name runId -Scope 1 -ValueOnly) -cne $script:runId) { throw 'Missing immediate-caller run ownership.' }
      'dummy-owned-job'
    }
    function New-ActivityRecoveryJob { 'dummy-owned-recovery-job' }
    function Start-AcceptanceProcess { param($Job,$Executable,$Arguments,$Directory,$Log,$ErrorLog) $calls.Add('external-service-start'); 'dummy-service' }
    function Wait-ActivityServices { param($Job) $calls.Add('ownership-checked') }
    function Assert-RecoveryJobClosed { param($RunId) $calls.Add('writers-closed') }
    function Stop-AcceptanceJob { param($Job)
      $calls.Add('stop-' + $Job)
      if ($case -in 'stop-failure','writers-unverified' -and $Job -eq 'dummy-owned-job') { throw 'dummy teardown failure' }
    }
    function Confirm-AcceptanceJobEmpty { param($Job)
      $calls.Add('independent-writers-stopped')
      if ($case -eq 'writers-unverified') { throw 'dummy unverified writers' }
    }
    function Close-AcceptanceJob { param($Job) $calls.Add('close-' + $Job) }
    function Wait-AcceptancePortsReleased { param($Ports,$RunId)
      $calls.Add('ports-after')
      if ($case -eq 'postcheck-failure') { throw 'dummy listener remains' }
    }
    function Invoke-ActivityWorker { param($Job,$Name,$Arguments,$Directory)
      $calls.Add($Name)
      if (($case -eq 'setup-failure' -and $Name -eq 'fixture-setup') -or
        ($case -eq 'integration-failure' -and $Name -eq 'integration') -or
        ($case -eq 'browser-failure' -and $Name -eq 'playwright') -or
        ($case -eq 'recovery-failure' -and $Name -eq 'fixture-recovery') -or
        ($case -eq 'migration-failure' -and $Name -eq 'migration') -or
        ($case -eq 'pg-runner-failure' -and $Name -eq 'integration') -or
        ($case -eq 'pg-fixture-failure' -and $Name -eq 'fixture-setup') -or
        ($case -eq 'pg-cleanup-failure' -and $Name -eq 'fixture-recovery')) { throw 'dummy worker failure' }
      if ($case -like 'pg-*' -and $Name -eq 'integration') {
        if ($Arguments -notcontains '--reporter=json' -or $Arguments -notcontains 'src/activity-qa.integration.test.ts') { throw 'Incorrect integration worker contract.' }
        $assertions = @(Get-ActivityIntegrationTestNames | ForEach-Object {
          @{ title=$_; status='passed'; duration=1; ancestorTitles=@('activity controlled PostgreSQL integration'); failureMessages=@() }
        })
        $report = @{
          success=$true; numTotalTests=5; numPassedTests=5; numFailedTests=0; numPendingTests=0; numTodoTests=0
          numFailedTestSuites=0; numPendingTestSuites=0
          testResults=@(@{name=(Join-Path $workspace 'apps/api/src/activity-qa.integration.test.ts');status='passed';assertionResults=$assertions})
        }
        switch ($case) {
          'pg-zero' { $report.numTotalTests=0; $report.numPassedTests=0; $report.testResults[0].assertionResults=@() }
          'pg-skipped' { $report.numPendingTests=1; $report.numPassedTests=4; $assertions[0].status='skipped' }
          'pg-partial' { $report.numTotalTests=4; $report.numPassedTests=4; $report.testResults[0].assertionResults=$assertions[0..3] }
          'pg-todo' { $report.numTodoTests=1; $report.numPassedTests=4; $assertions[0].status='todo' }
          'pg-failed' { $report.success=$false; $report.numFailedTests=1; $report.numPassedTests=4; $assertions[0].status='failed' }
          'pg-wrong-name' { $assertions[0].title='unexpected scenario' }
        }
        $report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $runDirectory 'integration.vitest.json')
      }
    }
    try {
      try { Invoke-ActivityRun } catch { $failures.Add($_.Exception.Message) }
      Finish-ActivityRun
      $expectedFailure = $case -notin 'preflight','acceptance','migration','recover','pg-pass'
      if (($failures.Count -gt 0) -ne $expectedFailure) { throw "Unexpected failure result for $case." }
      if ($case -in 'preflight','missing-approval','missing-review','identity','hash') {
        if ($calls -contains 'fixture-setup' -or $calls -contains 'fixture-recovery' -or $calls -contains 'migration') { throw 'Read-only or gate failure reached a writer.' }
      }
      if ($case -in 'acceptance','setup-failure','integration-failure','browser-failure','stop-failure','recovery-failure','postcheck-failure') {
        foreach ($required in 'fixture-recovery','ports-after','probe-Applied') {
          if ($calls -notcontains $required) { throw "Missing independent postcheck $required for $case." }
        }
        if ($calls.IndexOf('fixture-recovery') -lt $calls.IndexOf('writers-closed')) { throw 'Recovery ran before writer shutdown.' }
      }
      if ($case -eq 'migration' -and ($calls -contains 'fixture-setup' -or $calls -notcontains 'migration')) { throw 'Migration mode crossed fixture gate.' }
      if ($case -eq 'writers-unverified' -and $calls -contains 'fixture-recovery') { throw 'Recovery ran with unverified writers.' }
      if ($case -eq 'recover' -and $calls -notcontains 'fixture-recovery') { throw 'Reviewed recovery was not attempted.' }
      if ($case -eq 'recover-changed' -and $calls -contains 'fixture-recovery') { throw 'Recovery ran after a startup change.' }
      if ($case -like 'pg-*') {
        foreach ($forbidden in 'external-service-start','playwright','migration','ownership-checked') {
          if ($calls -contains $forbidden) { throw 'PostgreSQL-only mode crossed its execution boundary.' }
        }
        if ($case -in 'pg-no-confirm','pg-no-review','pg-identity','pg-no-migration') {
          if ($calls -contains 'fixture-setup' -or $calls -contains 'fixture-recovery') { throw 'Rejected preflight reached fixture writer.' }
        } else {
          if ($calls -notcontains 'fixture-recovery' -or $calls -notcontains 'ports-after') { throw 'Missing PostgreSQL-only cleanup.' }
          if ($case -eq 'pg-pass') {
            $proof=Get-Content -Raw -LiteralPath (Join-Path $runDirectory 'integration-result.json')|ConvertFrom-Json
            if ($proof.runId -cne $runId -or $proof.total -ne 5 -or $proof.tests.Count -ne 5 -or $proof.browser -cne 'NOT RUN') { throw 'Missing five-test run proof.' }
          }
        }
      }
      $message = 'postgresql://novo_qa:secret@127.0.0.1/novo_test ' + $password
      if ((Protect-Line $message) -match 'postgresql://|SYNTHETIC-SECRET') { throw 'Redaction failed.' }
      if ($case -in 'migration-failure','post-migration-failure','pg-runner-failure','pg-zero','pg-skipped','pg-partial','pg-fixture-failure','pg-cleanup-failure') {
        $exitStart = $source.LastIndexOf('if ($failures.Count) {')
        if ($exitStart -lt 0) { throw 'Missing actual operator exit block.' }
        $program = '$Mode = ''Migration''; $failures = [Collections.Generic.List[string]]::new(); $failures.Add(''synthetic failure'')' +
          [Environment]::NewLine + $source.Substring($exitStart)
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($program))
        $output = & (Join-Path $PSHOME 'pwsh.exe') -NoProfile -EncodedCommand $encoded 2>&1
        if ($LASTEXITCODE -ne 1 -or ($output -join ' ') -match 'ACTIVITY QA .* PASS') { throw 'Operator failure exit was masked.' }
        "PASS actual exit block $case exit=1"
      }
      "PASS operator mock $case"
    } finally {
      # Delete only the uniquely created mock directory within the system temp directory.
      $absolute = [IO.Path]::GetFullPath($workspace)
      $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
      if (-not $absolute.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or
          (Split-Path $absolute -Leaf) -notlike 'novo-07b-mock-*') { throw 'Unsafe mock cleanup path.' }
      Set-Location $oldLocation
      Remove-Item -LiteralPath $absolute -Recurse -Force
    }
  }
} finally {
  Set-Location $oldLocation
  foreach ($name in $snapshot.Keys) { [Environment]::SetEnvironmentVariable($name,$snapshot[$name],'Process') }
}
