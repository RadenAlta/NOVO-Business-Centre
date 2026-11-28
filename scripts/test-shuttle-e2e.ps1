[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateNotNullOrEmpty()]
  [string]$DatabaseUrl,
  [Parameter(Mandatory = $true)]
  [hashtable]$ReviewedCheckpointHashes,
  [Parameter(Mandatory = $true)]
  [ValidateNotNullOrEmpty()]
  [string]$ExpectedVolume,
  [switch]$ConfirmDisposableQa,
  [ValidateScript({ $_ -cmatch '^[a-f0-9]{32}$' })]
  [string]$RecoverRunId
)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent

function Get-SafeLogTail([string]$Path) {
  if (-not (Test-Path $Path)) { return 'No startup log was written.' }
  $tail = Get-Content -Path $Path -Tail 20 -ErrorAction SilentlyContinue
  if (-not $tail) { return 'Startup log is empty.' }
  return (($tail | ForEach-Object {
    $_ -replace '(?i)(postgres(?:ql)?://)[^@\s]+@', '$1<redacted>@' -replace '(?i)(DATABASE_URL|PGPASSWORD|POSTGRES_PASSWORD)\s*=\s*\S+', '$1=<redacted>'
  }) -join [Environment]::NewLine)
}

function Assert-ChildIsRunning([System.Diagnostics.Process]$Process, [string]$Name, [string]$LogPath) {
  $Process.Refresh()
  if ($Process.HasExited) {
    throw "$Name process exited before readiness (PID $($Process.Id), exit code $($Process.ExitCode)). Log tail:`n$(Get-SafeLogTail $LogPath)"
  }
}

function Get-HttpReadiness([string]$Name, [string]$Uri, [int]$ExpectedStatus) {
  try {
    $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
    if ($response.StatusCode -eq $ExpectedStatus) {
      return [PSCustomObject]@{ Ready = $true; Detail = "HTTP $($response.StatusCode)" }
    }
    return [PSCustomObject]@{ Ready = $false; Detail = "HTTP $($response.StatusCode), expected $ExpectedStatus" }
  } catch {
    $responseProperty = $_.Exception.PSObject.Properties['Response']
    if ($null -ne $responseProperty -and $null -ne $responseProperty.Value) {
      $statusProperty = $responseProperty.Value.PSObject.Properties['StatusCode']
      if ($null -ne $statusProperty -and $null -ne $statusProperty.Value) {
        return [PSCustomObject]@{ Ready = $false; Detail = "HTTP $([int]$statusProperty.Value)" }
      }
    }
    $message = $_.Exception.Message
    if ($message -match '(?i)actively refused|connection refused') {
      return [PSCustomObject]@{ Ready = $false; Detail = 'connection refused (server is still starting or unavailable)' }
    }
    if ($message -match '(?i)timed out|timeout') {
      return [PSCustomObject]@{ Ready = $false; Detail = 'request timed out' }
    }
    return [PSCustomObject]@{ Ready = $false; Detail = "$Name readiness request failed: $message" }
  }
}

Set-Location $workspace
. (Join-Path $PSScriptRoot 'acceptance-preflight.ps1')
Assert-AcceptanceWorktree $ReviewedCheckpointHashes

$container = 'novo-cp6-qa-pg17'
Assert-DisposableContainer $DatabaseUrl $container $ExpectedVolume -ConfirmDisposableQa:$ConfirmDisposableQa
Assert-DisposableSchema $container

$ports = if ($RecoverRunId) { @(4000, 5173, 8016) } else { @(4000, 5173) }
foreach ($port in $ports) {
  if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $port is already in use. The launcher will not replace an existing listener."
  }
}

$previousNodeEnv = $env:NODE_ENV
$previousDatabaseUrl = $env:DATABASE_URL
$previousE2eDatabaseUrl = $env:E2E_DATABASE_URL
$previousQaContainer = $env:NOVO_E2E_QA_CONTAINER
$previousRunId = $env:NOVO_E2E_RUN_ID
$previousViteApiUrl = $env:VITE_API_URL
$previousE2eWebUrl = $env:NOVO_E2E_WEB_URL
$previousWebOrigin = $env:WEB_ORIGIN
$previousPort = $env:PORT
$previousUploadDir = $env:UPLOAD_DIR
$runId = if ($RecoverRunId) { $RecoverRunId } else { [guid]::NewGuid().ToString('N') }
$env:NODE_ENV = 'test'
$env:DATABASE_URL = $DatabaseUrl
$env:E2E_DATABASE_URL = $DatabaseUrl
$env:NOVO_E2E_QA_CONTAINER = $container
$env:NOVO_E2E_RUN_ID = $runId
$env:VITE_API_URL = 'http://localhost:4000/api/v1'
$env:NOVO_E2E_WEB_URL = 'http://localhost:5173'
$env:WEB_ORIGIN = 'http://localhost:5173'
$env:PORT = '4000'
$env:UPLOAD_DIR = Join-Path $workspace 'work\e2e-uploads'
$job = $null
$recoverFixtures = $false
$acceptanceError = $null
$api = $null
$web = $null
$apiLog = Join-Path $workspace 'work\e2e-api.log'
$apiErrorLog = Join-Path $workspace 'work\e2e-api.err'
$webLog = Join-Path $workspace 'work\e2e-web.log'
$webErrorLog = Join-Path $workspace 'work\e2e-web.err'

try {
  New-Item -ItemType Directory -Force -Path (Join-Path $workspace 'work') | Out-Null
  $runLog = Join-Path $workspace "work/e2e-run-$runId.log"
  if ($RecoverRunId) {
    if (-not (Test-Path -LiteralPath $runLog -PathType Leaf) -or (Get-Content -LiteralPath $runLog -Raw).Trim() -cne $runId) {
      throw 'The requested run has no matching local recovery record.'
    }
    Complete-AcceptanceRun $null $runId $ports -RecoverFixtures
    return
  }
  Set-Content -LiteralPath $runLog -Value $runId -ErrorAction Stop
  Write-Host "E2E run ID: $runId (recovery record: $runLog)"
  $job = New-AcceptanceJob
  $api = Start-AcceptanceProcess $job 'node' @('--import', 'tsx', 'src/server.ts') (Join-Path $workspace 'apps/api') $apiLog $apiErrorLog
  Write-Host "Started API child PID $($api.Id) from $workspace on loopback port 4000."
  $web = Start-AcceptanceProcess $job 'node' @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5173', '--strictPort') (Join-Path $workspace 'apps/web') $webLog $webErrorLog
  Write-Host "Started Web child PID $($web.Id) from $workspace on loopback port 5173."
  $deadline = (Get-Date).AddSeconds(60)
  $apiReadiness = [PSCustomObject]@{ Ready = $false; Detail = 'not checked' }
  $webReadiness = [PSCustomObject]@{ Ready = $false; Detail = 'not checked' }
  do {
    Assert-ChildIsRunning $api 'API' $apiErrorLog
    Assert-ChildIsRunning $web 'Web' $webErrorLog
    $apiReadiness = Get-HttpReadiness 'API' 'http://127.0.0.1:4000/api/v1/healthz' 200
    $webReadiness = Get-HttpReadiness 'Web' 'http://127.0.0.1:5173' 200
    if ($apiReadiness.Ready -and $webReadiness.Ready) { break }
    Start-Sleep -Milliseconds 400
  } until ((Get-Date) -gt $deadline)
  if (-not ($apiReadiness.Ready -and $webReadiness.Ready)) {
    throw "Timed out after 60 seconds waiting for local servers. API: $($apiReadiness.Detail). Web: $($webReadiness.Detail). API logs: work/e2e-api.err; Web logs: work/e2e-web.err."
  }
  Assert-AcceptanceListenersOwned $job $ports
  Write-Host 'API and Web readiness and listener ownership checks passed; starting Playwright.'
  $recoverFixtures = $true
  $testLog = Join-Path $workspace "work/e2e-playwright-$runId.log"
  $testErrorLog = Join-Path $workspace "work/e2e-playwright-$runId.err"
  $playwright = Start-AcceptanceProcess $job 'node' @('node_modules/@playwright/test/cli.js', 'test', '--retries=0', '--fail-on-flaky-tests', 'e2e/shuttle-auth.smoke.spec.ts', 'e2e/shuttle-cashier-payment.spec.ts', 'e2e/shuttle-finance-journey.spec.ts') $workspace $testLog $testErrorLog
  $playwright.WaitForExit()
  Write-Host "Playwright exit $($playwright.ExitCode). Output: $testLog"
  if ($playwright.ExitCode -ne 0) { throw "Playwright failed for run $runId (exit $($playwright.ExitCode))." }
} catch {
  $acceptanceError = $_
} finally {
  try {
    Complete-AcceptanceRun $job $runId $ports -RecoverFixtures:$recoverFixtures -InitialError $acceptanceError
  } finally {
    $env:NODE_ENV = $previousNodeEnv
    $env:DATABASE_URL = $previousDatabaseUrl
    $env:E2E_DATABASE_URL = $previousE2eDatabaseUrl
    $env:NOVO_E2E_QA_CONTAINER = $previousQaContainer
    $env:NOVO_E2E_RUN_ID = $previousRunId
    $env:VITE_API_URL = $previousViteApiUrl
    $env:NOVO_E2E_WEB_URL = $previousE2eWebUrl
    $env:WEB_ORIGIN = $previousWebOrigin
    $env:PORT = $previousPort
    $env:UPLOAD_DIR = $previousUploadDir
  }
}
