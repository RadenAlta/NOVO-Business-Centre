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
  [switch]$ConfirmDisposableQa
)

# CP6 F4 real-service acceptance. This launcher accepts only the pre-existing
# disposable CP6 database and never deploys migrations, resets data, or seeds.
$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$container = 'novo-cp6-qa-pg17'
$expectedModelVersion = 'activity-category-v0.2-39098d6f4f26'
$mlDirectory = Join-Path $workspace 'services\ml'
$python = Join-Path $mlDirectory '.venv\Scripts\python.exe'
$artifactDirectory = Join-Path $mlDirectory 'models\activity_category_v02_final'
$workDirectory = Join-Path $workspace 'work'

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
    if ($response.StatusCode -eq $ExpectedStatus) { return [PSCustomObject]@{ Ready = $true; Response = $response; Detail = "HTTP $($response.StatusCode)" } }
    return [PSCustomObject]@{ Ready = $false; Response = $null; Detail = "HTTP $($response.StatusCode), expected $ExpectedStatus" }
  } catch {
    $responseProperty = $_.Exception.PSObject.Properties['Response']
    if ($null -ne $responseProperty -and $null -ne $responseProperty.Value) {
      $statusProperty = $responseProperty.Value.PSObject.Properties['StatusCode']
      if ($null -ne $statusProperty -and $null -ne $statusProperty.Value) {
        return [PSCustomObject]@{ Ready = $false; Response = $null; Detail = "HTTP $([int]$statusProperty.Value)" }
      }
    }
    return [PSCustomObject]@{ Ready = $false; Response = $null; Detail = $_.Exception.Message }
  }
}

Set-Location $workspace
. (Join-Path $PSScriptRoot 'acceptance-preflight.ps1')
Assert-AcceptanceWorktree $ReviewedCheckpointHashes
if (-not (Test-Path $python)) { throw 'F4 Python virtual environment is unavailable.' }
if (-not (Test-Path (Join-Path $artifactDirectory 'activity_category_v02.joblib')) -or -not (Test-Path (Join-Path $artifactDirectory 'activity_category_v02_evaluation.json'))) {
  throw 'Approved final F4 artifact is incomplete; refusing a fallback or retraining path.'
}

Assert-DisposableContainer $DatabaseUrl $container $ExpectedVolume -ConfirmDisposableQa:$ConfirmDisposableQa
Assert-DisposableSchema $container

foreach ($port in 4000, 5173, 8016) {
  if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "Port $port is already in use. The launcher will not replace an unrelated listener." }
}

$previous = @{}
foreach ($name in @('NODE_ENV', 'DATABASE_URL', 'E2E_DATABASE_URL', 'NOVO_E2E_QA_CONTAINER', 'NOVO_E2E_RUN_ID', 'WEB_ORIGIN', 'PORT', 'UPLOAD_DIR', 'ML_SERVICE_URL', 'VITE_API_URL', 'NOVO_E2E_WEB_URL', 'NOVO_ML_SERVING_MODE', 'NOVO_ACTIVITY_MODEL_DIR', 'NOVO_ACTIVITY_MODEL_VERSION')) {
  $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
$fastApi = $null
$runId = [guid]::NewGuid().ToString('N')
$job = $null
$recoverFixtures = $false
$acceptanceError = $null
$api = $null
$web = $null

try {
  New-Item -ItemType Directory -Force -Path $workDirectory | Out-Null
  $runLog = Join-Path $workspace "work/e2e-run-$runId.log"
  Set-Content -LiteralPath $runLog -Value $runId -ErrorAction Stop
  Write-Host "E2E run ID: $runId (recovery record: $runLog)"
  $job = New-AcceptanceJob
  $env:NOVO_E2E_RUN_ID = $runId
  $env:NODE_ENV = 'test'
  $env:DATABASE_URL = $DatabaseUrl
  $env:E2E_DATABASE_URL = $DatabaseUrl
  $env:NOVO_E2E_QA_CONTAINER = $container
  $env:WEB_ORIGIN = 'http://localhost:5173'
  $env:PORT = '4000'
  $env:UPLOAD_DIR = Join-Path $workDirectory 'cp6-f4-e2e-uploads'
  $env:ML_SERVICE_URL = 'http://127.0.0.1:8016'
  $env:VITE_API_URL = 'http://localhost:4000/api/v1'
  $env:NOVO_E2E_WEB_URL = 'http://localhost:5173'
  $env:NOVO_ML_SERVING_MODE = 'activity_only'
  $env:NOVO_ACTIVITY_MODEL_DIR = $artifactDirectory
  $env:NOVO_ACTIVITY_MODEL_VERSION = $expectedModelVersion

  $fastApiLog = Join-Path $workDirectory 'cp6-f4-fastapi.log'
  $fastApiErrorLog = Join-Path $workDirectory 'cp6-f4-fastapi.err'
  $apiLog = Join-Path $workDirectory 'cp6-f4-api.log'
  $apiErrorLog = Join-Path $workDirectory 'cp6-f4-api.err'
  $webLog = Join-Path $workDirectory 'cp6-f4-web.log'
  $webErrorLog = Join-Path $workDirectory 'cp6-f4-web.err'

  $fastApi = Start-AcceptanceProcess $job $python @('-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8016') $mlDirectory $fastApiLog $fastApiErrorLog
  Write-Host "Started F4-only FastAPI child PID $($fastApi.Id) on 127.0.0.1:8016."
  $deadline = (Get-Date).AddSeconds(60)
  $f4Ready = $null
  do {
    Assert-ChildIsRunning $fastApi 'FastAPI' $fastApiErrorLog
    $candidate = Get-HttpReadiness 'FastAPI' 'http://127.0.0.1:8016/healthz' 200
    if ($candidate.Ready) { $f4Ready = $candidate; break }
    Start-Sleep -Milliseconds 400
  } until ((Get-Date) -gt $deadline)
  if ($null -eq $f4Ready) { throw "Timed out waiting for FastAPI readiness. Log tail:`n$(Get-SafeLogTail $fastApiErrorLog)" }
  $f4Health = $f4Ready.Response.Content | ConvertFrom-Json
  if ($f4Health.status -ne 'ok' -or $f4Health.serving_mode -ne 'activity_only' -or $f4Health.activity_model -ne 'loaded' -or $f4Health.models -ne 'unavailable') { throw 'FastAPI health does not confirm activity-only F4 readiness.' }
  Assert-AcceptanceListenersOwned $job @(8016)
  $directPrediction = Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'http://127.0.0.1:8016/v1/activity-category/predict' -ContentType 'application/json' -Body (@{ note_deidentified = 'Petugas gudang memeriksa stok minuman sintetis sebelum toko dibuka.' } | ConvertTo-Json -Compress) -TimeoutSec 10
  $directBody = $directPrediction.Content | ConvertFrom-Json
  if ($directPrediction.StatusCode -ne 200 -or $directBody.model_version -ne $expectedModelVersion -or $directBody.predicted_category -notin @('INVENTORY', 'SALES', 'SERVICE', 'ADMINISTRATION')) { throw 'Real FastAPI prediction did not match the approved F4 contract.' }

  $api = Start-AcceptanceProcess $job 'node' @('--import', 'tsx', 'src/server.ts') (Join-Path $workspace 'apps/api') $apiLog $apiErrorLog
  $web = Start-AcceptanceProcess $job 'node' @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5173', '--strictPort') (Join-Path $workspace 'apps/web') $webLog $webErrorLog
  Write-Host "Started Express child PID $($api.Id) and Vite child PID $($web.Id)."
  $deadline = (Get-Date).AddSeconds(60)
  $apiReady = $null
  $webReady = $null
  do {
    Assert-ChildIsRunning $api 'Express API' $apiErrorLog
    Assert-ChildIsRunning $web 'Vite Web' $webErrorLog
    $apiReady = Get-HttpReadiness 'Express API' 'http://127.0.0.1:4000/api/v1/healthz' 200
    $webReady = Get-HttpReadiness 'Vite Web' 'http://127.0.0.1:5173' 200
    if ($apiReady.Ready -and $webReady.Ready) { break }
    Start-Sleep -Milliseconds 400
  } until ((Get-Date) -gt $deadline)
  if (-not ($apiReady.Ready -and $webReady.Ready)) { throw "Timed out waiting for Express/Vite. API: $($apiReady.Detail). Web: $($webReady.Detail)." }

  Assert-AcceptanceListenersOwned $job @(4000, 5173, 8016)
  $recoverFixtures = $true
  $testLog = Join-Path $workspace "work/e2e-playwright-$runId.log"
  $testErrorLog = Join-Path $workspace "work/e2e-playwright-$runId.err"
  $playwright = Start-AcceptanceProcess $job 'node' @('node_modules/@playwright/test/cli.js', 'test', '--retries=0', '--fail-on-flaky-tests', 'e2e/activity-classification.real.spec.ts', '--reporter=list') $workspace $testLog $testErrorLog
  $playwright.WaitForExit()
  Write-Host "Playwright exit $($playwright.ExitCode). Output: $testLog"
  if ($playwright.ExitCode -ne 0) { throw "Playwright failed for run $runId (exit $($playwright.ExitCode))." }
} catch {
  $acceptanceError = $_
} finally {
  try {
    Complete-AcceptanceRun $job $runId @(4000, 5173, 8016) -RecoverFixtures:$recoverFixtures -InitialError $acceptanceError
  } finally {
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
  }
}
