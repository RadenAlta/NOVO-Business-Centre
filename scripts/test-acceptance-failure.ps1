$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

$helper = Join-Path $PSScriptRoot 'acceptance-preflight.ps1'

& {
  Set-StrictMode -Version Latest
  $refused = [Exception]::new('connection refused')
  $timeout = [Exception]::new('request timed out')
  $unavailable = [Exception]::new('HTTP service unavailable')
  $unavailable | Add-Member -NotePropertyName Response -NotePropertyValue (
    [pscustomobject]@{ StatusCode = [System.Net.HttpStatusCode]::ServiceUnavailable }
  )
  $noStatus = [Exception]::new('response has no status')
  $noStatus | Add-Member -NotePropertyName Response -NotePropertyValue ([pscustomobject]@{})

  function Invoke-WebRequest {
    [CmdletBinding()]
    param([string]$Uri, [switch]$UseBasicParsing, [int]$TimeoutSec)
    if ($readinessCase['Exception']) { throw $readinessCase['Exception'] }
    return [pscustomobject]@{ StatusCode = $readinessCase.SuccessStatus }
  }

  foreach ($launcher in 'test-shuttle-e2e.ps1', 'test-f4-real-e2e.ps1') {
    $tokens = $null
    $errors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile(
      (Join-Path $PSScriptRoot $launcher), [ref]$tokens, [ref]$errors
    )
    if ($errors) { throw "Could not parse $launcher." }
    $readiness = $ast.Find({
      param($node)
      $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Get-HttpReadiness'
    }, $false)
    if (-not $readiness) { throw "Missing readiness function in $launcher." }
    # Load just the readiness function. This never executes a launcher or opens a socket.
    . ([scriptblock]::Create($readiness.Extent.Text))
    $shuttle = $launcher -ceq 'test-shuttle-e2e.ps1'
    foreach ($readinessCase in @(
      @{ Name='connection refused'; Exception=$refused; Ready=$false; Detail='connection refused' },
      @{ Name='timeout'; Exception=$timeout; Ready=$false; Detail='request timed out' },
      @{ Name='HTTP 503'; Exception=$unavailable; Ready=$false; Detail='HTTP 503' },
      @{ Name='response without status'; Exception=$noStatus; Ready=$false; Detail='response has no status' },
      @{ Name='HTTP 204'; SuccessStatus=204; Ready=$false; Detail='HTTP 204, expected 200' },
      @{ Name='HTTP 200'; SuccessStatus=200; Ready=$true; Detail='HTTP 200' }
    )) {
      $result = Get-HttpReadiness 'Dummy' 'http://127.0.0.1:1/healthz' 200
      if ($result.Ready -cne $readinessCase.Ready -or -not $result.Detail.Contains($readinessCase.Detail)) {
        throw "Unexpected readiness for $launcher / $($readinessCase.Name): $($result.Detail)"
      }
      if (-not $shuttle -and ($null -ne $result.Response) -ne $readinessCase.Ready) {
        throw "F4 readiness returned an unexpected response for $($readinessCase.Name)."
      }
      Write-Output "PASS $launcher / readiness $($readinessCase.Name)"
    }
  }
}

foreach ($launcher in 'test-shuttle-e2e.ps1', 'test-f4-real-e2e.ps1') {
  $line = Get-Content (Join-Path $PSScriptRoot $launcher) |
    Where-Object { $_ -match '^\s*\$playwright = Start-AcceptanceProcess ' }
  if (@($line).Count -ne 1) { throw "Cannot identify Playwright invocation in $launcher." }
  $flags = @([regex]::Matches($line, "'(--(?:retries=[0-9]+|fail-on-flaky-tests))'") |
    ForEach-Object { $_.Groups[1].Value })
  if (($flags -join ' ') -cne '--retries=0 --fail-on-flaky-tests') {
    throw "Unexpected retry or flaky-test settings in $launcher."
  }

  $previous = @{}
  foreach ($entry in @{
    NOVO_TEST_HELPER_PATH = $helper
    NOVO_TEST_PLAYWRIGHT_FLAGS = ($flags -join ' ')
    NOVO_TEST_ACCEPTANCE_SCENARIO = ''
  }.GetEnumerator()) {
    $previous[$entry.Key] = [Environment]::GetEnvironmentVariable($entry.Key, 'Process')
    [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
  }
  $child = @'
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$env:CI = '1'
. $env:NOVO_TEST_HELPER_PATH
$scenario = $env:NOVO_TEST_ACCEPTANCE_SCENARIO
function Stop-AcceptanceRun {
  if ($scenario -in @('recovery-failure', 'both-fail')) { throw 'dummy recovery failed' }
}

$flags = $env:NOVO_TEST_PLAYWRIGHT_FLAGS.Split(' ')
& node -e 'const [s,...args] = process.argv.slice(1); const r = args.find(a=>a.startsWith("--retries=")); if (s === "first-cleanup") process.exit(r === "--retries=0" ? 12 : 0); if (s === "test-failure" || s === "both-fail") process.exit(13);' -- $scenario @flags
$testExit = $LASTEXITCODE
$initial = $null
if ($testExit -ne 0) {
  try { throw "dummy Playwright failed (exit $testExit)" } catch { $initial = $_ }
}
try {
  Complete-AcceptanceRun $null ('a' * 32) @() -RecoverFixtures -InitialError $initial
  exit 0
} catch {
  Write-Output $_.Exception.Message
  exit 1
}
'@
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))
  try {
    foreach ($case in @(
      @{ Name = 'first-cleanup'; Exit = 1; Messages = @('exit 12') },
      @{ Name = 'test-failure'; Exit = 1; Messages = @('exit 13') },
      @{ Name = 'recovery-failure'; Exit = 1; Messages = @('dummy recovery failed') },
      @{ Name = 'both-fail'; Exit = 1; Messages = @('exit 13', 'dummy recovery failed') },
      @{ Name = 'pass'; Exit = 0; Messages = @() }
    )) {
      $env:NOVO_TEST_ACCEPTANCE_SCENARIO = $case.Name
      $output = & (Join-Path $PSHOME 'pwsh.exe') -NoProfile -NonInteractive -EncodedCommand $encoded
      if ($LASTEXITCODE -ne $case.Exit) { throw "Unexpected exit for $launcher / $($case.Name): $output" }
      foreach ($message in $case.Messages) {
        if (($output -join "`n") -notlike "*$message*") { throw "Missing failure detail for $launcher / $($case.Name)." }
      }
      Write-Output "PASS $launcher / $($case.Name) (exit $($case.Exit))"
    }
  } finally {
    foreach ($name in $previous.Keys) {
      [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
  }
}

& {
  . $helper
  function Get-AcceptanceListeners {
    [pscustomobject]@{ LocalPort = 4000; LocalAddress = '127.0.0.1'; OwningProcess = 12345 }
  }
  function Test-AcceptanceListenerOwner { return $false }
  $refused = $false
  try {
    Assert-AcceptanceListenersOwned $null @(4000)
  } catch {
    if ($_.Exception.Message -notlike '*PID 12345*outside this acceptance job*') { throw }
    $refused = $true
  }
  if (-not $refused) { throw 'A listener outside the job was accepted.' }
  'PASS listener outside job rejected before fixture execution'

  $failed = $false
  try {
    Wait-AcceptancePortsReleased @(4000) ('a' * 32) -TimeoutMs 0
  } catch {
    if ($_.Exception.Message -notlike '*Listeners remained after job cleanup: port 4000 PID 12345*') { throw }
    $failed = $true
  }
  if (-not $failed) { throw 'Residual listener was treated as successful cleanup.' }
  'PASS residual listener fails cleanup and reports port and PID'

  $observations = [Collections.Generic.Queue[bool]]::new()
  $observations.Enqueue($true)
  $observations.Enqueue($false)
  function Get-AcceptanceListeners {
    if ($observations.Dequeue()) {
      [pscustomobject]@{ LocalPort = 4000; LocalAddress = '127.0.0.1'; OwningProcess = 12345 }
    }
  }
  Wait-AcceptancePortsReleased @(4000) ('a' * 32) -TimeoutMs 1000
  'PASS bounded cleanup wait tolerates a transient listener'
}

& {
  . $helper
  $job = New-AcceptanceJob
  $log = [IO.Path]::GetTempFileName()
  $err = [IO.Path]::GetTempFileName()
  $pidFile = [IO.Path]::GetTempFileName()
  try {
    $code = 'const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore", windowsHide: true }); require("node:fs").writeFileSync(process.argv[1], String(child.pid)); child.unref();'
    $wrapper = Start-AcceptanceProcess $job 'node' @('-e', $code, $pidFile) $PSScriptRoot $log $err
    if (-not $wrapper.WaitForExit(12000) -or $wrapper.ExitCode -ne 0) {
      throw 'The dummy launcher failed to start a detached descendant.'
    }
    $childPid = [int]([IO.File]::ReadAllText($pidFile))
    if (-not (Test-AcceptanceListenerOwner $job $childPid)) { throw 'Detached descendant escaped the Windows job.' }
    if (Test-AcceptanceListenerOwner $job $PID) { throw 'Harness power shell must remain outside the Windows job.' }
    Stop-AcceptanceJob $job
    if (Get-Process -Id $childPid -ErrorAction SilentlyContinue) { throw 'Detached descendant survived job cleanup.' }
    'PASS a detached descendant remains in the job after its parent exits and is stopped by cleanup'
  } finally {
    Close-AcceptanceJob $job
    Remove-Item -LiteralPath $log,$err,$pidFile
  }
}

& {
  . $helper
  $workspace = Split-Path $PSScriptRoot -Parent
  $job = New-AcceptanceJob
  $paths = @(1..9 | ForEach-Object { [IO.Path]::GetTempFileName() })
  $ports = [Collections.Generic.List[int]]::new()
  $processIds = [Collections.Generic.List[int]]::new()
  $body = 'import net from "node:net"; import fs from "node:fs"; const server = net.createServer(); server.listen(0, "127.0.0.1", () => fs.writeFileSync(process.argv[1], JSON.stringify({ pid: process.pid, port: server.address().port })));'
  try {
    $cases = @(
      @{ Name='Node'; Directory=$workspace; Prefix=@(); Code=$body },
      @{ Name='Node with tsx'; Directory=(Join-Path $workspace 'apps/api'); Prefix=@('--import','tsx'); Code=$body },
      @{ Name='Node with Vite'; Directory=(Join-Path $workspace 'apps/web'); Prefix=@(); Code=('await import("vite"); ' + $body) }
    )
    for ($index=0; $index -lt $cases.Count; $index++) {
      $case = $cases[$index]
      $metadata = $paths[3*$index]
      $arguments = $case.Prefix + @('--input-type=module','-e',$case.Code,$metadata)
      $process = Start-AcceptanceProcess $job 'node' $arguments $case.Directory $paths[3*$index+1] $paths[3*$index+2]
      $deadline = [DateTime]::UtcNow.AddSeconds(12)
      do {
        $json = [IO.File]::ReadAllText($metadata)
        if ($json -or $process.HasExited) { break }
        Start-Sleep -Milliseconds 100
      } while ([DateTime]::UtcNow -lt $deadline)
      if (-not $json) { throw "Dummy listener did not start for $($case.Name)." }
      $listener = $json | ConvertFrom-Json
      if ($listener.pid -ne $process.Id -or -not (Test-AcceptanceListenerOwner $job $listener.pid)) {
        throw 'Dummy listener PID differs from the direct process or is outside the job.'
      }
      $processIds.Add([int]$listener.pid)
      $ports.Add([int]$listener.port)
      "PASS $($case.Name) listener PID $($listener.pid) is the direct job member on port $($listener.port)"
    }
    Stop-AcceptanceJob $job
    foreach ($processId in $processIds) {
      if (Get-Process -Id $processId -ErrorAction SilentlyContinue) { throw "Dummy process $processId survived." }
    }
    $rebind = 'const net=require("node:net"); for(const port of process.argv.slice(1)) {const s=net.createServer(); s.on("error", e=>{console.error(e.code); process.exitCode=1;}); s.listen(+port,"127.0.0.1",()=>s.close());}'
    & node -e $rebind -- @($ports)
    if ($LASTEXITCODE -ne 0) { throw 'A dummy listener port remained in use.' }
    'PASS all dummy processes exited and their ports can be bound again'
  } finally {
    Close-AcceptanceJob $job
    Remove-Item -LiteralPath $paths
  }
  if (-not $job.IsClosed) { throw 'Native Job Object handle remained open.' }
  'PASS native job handle closed'
}

& {
  . $helper
  $workspace = Split-Path $PSScriptRoot -Parent
  $job = New-AcceptanceJob
  $invalidJob = [Microsoft.Win32.SafeHandles.SafeFileHandle]::new([IntPtr]::Zero, $false)
  $paths = @(1..3 | ForEach-Object { [IO.Path]::GetTempFileName() })
  try {
    $node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
    $arguments = @('-e','require("node:fs").writeFileSync(process.argv[1],"unexpected");',$paths[0])
    $assignmentFailed = $false
    try {
      $unexpected = [NovoAcceptanceNativeJob]::StartSuspended($invalidJob, $node, $arguments, $workspace, $paths[1], $paths[2])
      $unexpected.Dispose()
    } catch [System.ComponentModel.Win32Exception] { $assignmentFailed = $true }
    if (-not $assignmentFailed) { throw 'An invalid job did not fail assignment.' }
    $startupFailed = $false
    try {
      $unexpected = [NovoAcceptanceNativeJob]::StartSuspended($job, (Join-Path $workspace 'missing-acceptance-dummy.exe'), @(), $workspace, $paths[1], $paths[2])
      $unexpected.Dispose()
    } catch [System.ComponentModel.Win32Exception] { $startupFailed = $true }
    if (-not $startupFailed) { throw 'A missing executable did not fail startup.' }
    function Resume-AcceptanceChild {
      param($Child, $Job)
      $script:failedResumePid = $Child.Id
      throw 'injected resume failure'
    }
    $resumeFailed = $false
    try {
      Start-AcceptanceProcess $job $node $arguments $workspace $paths[1] $paths[2]
    } catch {
      if ($_.Exception.Message -ne 'injected resume failure') { throw }
      $resumeFailed = $true
    }
    Confirm-AcceptanceJobEmpty $job
    if (-not $resumeFailed -or [IO.File]::ReadAllText($paths[0]) -or
        (Get-Process -Id $script:failedResumePid -ErrorAction SilentlyContinue)) {
      throw 'A failed startup or resume left application activity or a process behind.'
    }
    'PASS invalid job assignment, missing executable and injected resume failure fail closed'
  } finally {
    Close-AcceptanceJob $job
    Remove-Item -LiteralPath $paths
  }
}

& {
  . $helper
  $run = 'a' * 32
  $recoveries = [Collections.Generic.List[string]]::new()
  function Stop-AcceptanceJob { throw 'dummy process teardown failed' }
  function Confirm-AcceptanceJobEmpty {
    if (-not $empty) { throw 'dummy writer still running' }
  }
  function Close-AcceptanceJob {}
  function Wait-AcceptancePortsReleased { throw 'dummy port remained occupied' }
  function Invoke-AcceptanceFixtureRecovery {
    param($RunId)
    $recoveries.Add($RunId)
    throw 'dummy database identity changed'
  }
  $empty = $true
  try { Stop-AcceptanceRun ([object]::new()) $run @(4000) -RecoverFixtures; throw 'Expected failure' }
  catch {
    foreach ($expected in 'dummy process teardown failed','dummy database identity changed','dummy port remained occupied') {
      if ($_.Exception.Message -notlike "*$expected*") { throw }
    }
  }
  if ($recoveries.Count -ne 1 -or $recoveries[0] -cne $run) { throw 'Recovery did not use the scoped run exactly once.' }
  'PASS recovery attempted after independently verified writer shutdown; teardown and recovery errors remain separate'
  $empty = $false
  try { Stop-AcceptanceRun ([object]::new()) $run @(4000) -RecoverFixtures; throw 'Expected failure' }
  catch { if ($_.Exception.Message -notlike '*Fixture recovery deferred*') { throw } }
  if ($recoveries.Count -ne 1) { throw 'Recovery ran with an unverified writer.' }
  'PASS recovery deferred when writer shutdown is unverified'
}

& {
  . $helper
  $runId = [guid]::NewGuid().ToString('N')
  $fixtureJobRecordMock = @{ Value = $null }
  function Set-Content { [CmdletBinding()]param($LiteralPath, $Value) $fixtureJobRecordMock.Value = $Value }
  function Test-Path { param($LiteralPath, $PathType) return $null -ne $fixtureJobRecordMock.Value }
  function Get-Content { param($LiteralPath, [switch]$Raw) return $fixtureJobRecordMock.Value }
  $job = New-AcceptanceJob
  try {
    $inUse = $false
    try { Assert-RecoveryJobClosed $runId } catch {
      if ($_.Exception.Message -notlike '*job still exists*') { throw }
      $inUse = $true
    }
    if (-not $inUse) { throw 'Recovery accepted a live job.' }
  } finally {
    Close-AcceptanceJob $job
  }
  Assert-RecoveryJobClosed $runId
  $fixtureJobRecordMock.Value = "$runId|$((Get-AcceptanceSessionId) + 1)"
  $wrongSession = $false
  try { Assert-RecoveryJobClosed $runId } catch {
    if ($_.Exception.Message -notlike '*current Windows session*') { throw }
    $wrongSession = $true
  }
  if (-not $wrongSession) { throw 'Recovery accepted a record from another Windows session.' }
  'PASS manual recovery requires the recorded Windows session and absence of the named job'
}
