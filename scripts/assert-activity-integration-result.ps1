function Get-ActivityIntegrationTestNames {
  return @(
    'creates one activity/audit atomically and denial does not mutate',
    'rolls back actual router create and correction when transaction audit throws',
    'allows one of two concurrent corrections and emits exactly one correction audit',
    'rejects cross-tenant detail, correction, cursor, audit and creator association',
    'reconciles half-open WIB boundaries against independent raw-row SQL'
  )
}

function Assert-ActivityIntegrationResult([string]$Path, [string]$RunId, [string]$TestFile) {
  if ($RunId -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid integration result run ID.' }
  $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe integration report.' }
  $report = Get-Content -Raw -LiteralPath $Path | ConvertFrom-Json
  if ($report.success -ne $true -or $report.numTotalTests -ne 5 -or $report.numPassedTests -ne 5 -or
      $report.numFailedTests -ne 0 -or $report.numPendingTests -ne 0 -or $report.numTodoTests -ne 0 -or
      $report.numFailedTestSuites -ne 0 -or $report.numPendingTestSuites -ne 0 -or
      @($report.testResults).Count -ne 1) { throw 'Expected exactly five executed passing integration tests, without skips or failures.' }
  $file = $report.testResults[0]
  if ($file.status -cne 'passed' -or
      -not [IO.Path]::GetFullPath($file.name).Equals([IO.Path]::GetFullPath($TestFile),[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Integration result file or suite status differs.'
  }
  $names = @(Get-ActivityIntegrationTestNames)
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $assertions = @($file.assertionResults)
  if ($assertions.Count -ne 5) { throw 'Integration assertion count differs.' }
  foreach ($test in $assertions) {
    if ($test.title -cnotin $names -or -not $seen.Add($test.title) -or $test.status -cne 'passed' -or
        @($test.failureMessages).Count -ne 0 -or @($test.ancestorTitles).Count -lt 1 -or
        $test.ancestorTitles[-1] -cne 'activity controlled PostgreSQL integration' -or
        $null -eq $test.duration -or $test.duration -lt 0) {
      throw 'Integration scenario missing, skipped, duplicated or failed.'
    }
  }
  return @{
    runId = $RunId; phase = 'PostgreSQLIntegration'; runnerExit = 0; passed = $true
    testFile = $TestFile; tests = @($assertions | ForEach-Object { @{ name=$_.title; status=$_.status; durationMs=$_.duration } })
    total = 5; skipped = 0; failed = 0; browser = 'NOT RUN'; migration = 'NOT RUN'
    rawReportSha256 = (Get-FileHash -LiteralPath $Path).Hash
  }
}
