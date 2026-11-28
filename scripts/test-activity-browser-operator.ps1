$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$source=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'prepare-activity-browser.ps1')
$boundary=$source.IndexOf('# Definitions above')
if($boundary -lt 0){throw 'Missing isolated definitions boundary'}
$definitions=[ScriptBlock]::Create($source.Substring(0,$boundary).Replace('$workspace = Split-Path $PSScriptRoot -Parent', '$workspace = [IO.Path]::GetTempPath()'))
$tokens=$null;$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count){throw 'Browser operator syntax failed'}
$invoke=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Invoke-ActivityRun'},$true).Extent.Text
if($invoke -match 'vitest|prisma|migrate|test-shuttle|test-f4|prepare-activity-qa|PostgreSQLIntegration'){throw 'Forbidden dispatch dependency'}
$results=[Collections.Generic.List[string]]::new()
$saved=@{}
foreach($entry in Get-ChildItem Env:){$saved[$entry.Name]=$entry.Value}
try {
 foreach($case in @('pass','preflight','no-review','no-write','identity','database','migration','residue','hash','listener','discovery','browser','fixture','cleanup','writers','postcheck','evidence')) {
  . $definitions
  $workspace=Join-Path ([IO.Path]::GetTempPath()) ('novo-browser-mock-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $workspace | Out-Null
  $script:runId='a'*32;$runDirectory=$null;$job=$null;$apiProcess=$null;$webProcess=$null
  $fixtureAttempted=$false;$recoveryArmed=$false;$containerId=$null;$script:outputPlan=[Collections.Generic.List[object]]::new();$script:rawDirectory=$null;$script:writersStopped=$false
  $failures=[Collections.Generic.List[string]]::new();$calls=[Collections.Generic.List[string]]::new()
  $Mode=if($case -ceq 'preflight'){'Preflight'}else{'ActivityBrowser'}
  $ConfirmReviewedCandidate=$case -cne 'no-review';$ConfirmSyntheticWrites=$case -cne 'no-write'
  function New-BrowserPrivateDirectory {param($id) $raw=Join-Path $workspace 'private';New-Item -ItemType Directory -Path $raw -Force | Out-Null;return $raw}
  function Assert-ActivityWorktree {if($case -ceq 'hash'){throw 'Mock fingerprint mismatch'}}
  function Get-Command {return [pscustomobject]@{Source='mock-docker.exe'}}
  function Get-QaContainerId {if($case -ceq 'identity'){throw 'Mock container identity mismatch'};return ('b'*64)}
  function Assert-NoAcceptanceListeners {if($case -ceq 'listener'){throw 'Mock foreign listener'}}
  function Invoke-QaRead {return 'SyntheticMockCredential'}
  function Invoke-ActivityProbe {param($state)
   if($state -cne 'Applied'){throw 'Wrong migration invocation'}
   if($case -ceq 'database'){throw 'Mock authenticated database mismatch'}
   if($case -ceq 'postcheck' -and $calls.Contains('fixture-setup')){throw 'Mock postcheck failure'}
   return @{migrations=12;migration012=$(if($case -ceq 'migration'){'Absent'}else{'Applied'});syntheticResidue=$(if($case -ceq 'residue'){1}else{0});identity=@{database='novo_test'}}
  }
  function Get-AcceptanceSessionId {return 1}
  function New-AcceptanceJob {return 'mock-job'}
  function Start-AcceptanceProcess {param($j,$file,$argv);$calls.Add('service');return [pscustomobject]@{Id=1}}
  function Wait-ActivityServices {if($case -ceq 'writers'){throw 'Mock listener outside job'};$calls.Add('owned-listeners')}
  function Invoke-ActivityWorker {param($j,$name,$argv,$directory,$timeout)
   $calls.Add($name)
   if(($case -ceq 'discovery' -and $name -ceq 'browser-discovery-validation') -or ($case -ceq 'browser' -and $name -ceq 'browser') -or
      ($case -ceq 'fixture' -and $name -ceq 'fixture-setup') -or ($case -ceq 'cleanup' -and $name -ceq 'fixture-recovery')) {throw "Mock worker $name failed"}
   if($name -ceq 'browser-discovery'){[IO.File]::WriteAllText((Join-Path $script:rawDirectory 'browser-discovery.json'),'{}')}
  }
  function Stop-AcceptanceJob {if($case -ceq 'writers'){throw 'Mock stop failed'}}
  function Confirm-AcceptanceJobEmpty {if($case -ceq 'writers'){throw 'Mock live writer'}}
  function Close-AcceptanceJob {}
  function Assert-RecoveryJobClosed {if($case -ceq 'writers'){throw 'Mock writer still exists'}}
  function New-ActivityRecoveryJob {return 'mock-recovery'}
  function Wait-AcceptancePortsReleased {if($case -ceq 'writers'){throw 'Mock listener remains'}}
  function Write-ActivityEvidenceManifest {if($case -ceq 'evidence'){throw 'Mock missing evidence'}}
  try {
   try{Invoke-ActivityRun}catch{$failures.Add('Run failed')}
   Finish-ActivityRun
   if($runDirectory){try{Write-ActivityEvidenceManifest}catch{$failures.Add('Evidence failed')}}
   if($case -cin @('pass','preflight')){if($failures.Count){throw "Unexpected mock failure $case"}}elseif(-not $failures.Count){throw "Failure masked: $case"}
   if($case -cin @('no-review','no-write','identity','database','migration','residue','hash','listener','discovery','preflight') -and $calls.Contains('fixture-setup')){throw 'Guard reached fixture mutation'}
   if($case -ceq 'pass' -and (-not $calls.Contains('browser') -or -not $calls.Contains('fixture-recovery'))){throw 'Missing browser/recovery dispatch'}
   if($case -ceq 'fixture' -and -not $calls.Contains('fixture-recovery')){throw 'Partial fixture did not recover'}
   if($case -ceq 'writers' -and $calls.Contains('fixture-recovery')){throw 'Recovery before writer shutdown'}
   if($calls | Where-Object {$_ -match 'integration|migration|vitest|F4|shuttle'}){throw 'Forbidden worker called'}
   $results.Add("PASS browser operator $case")
  } finally {
   $absolute=[IO.Path]::GetFullPath($workspace);$temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
   if(-not $absolute.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $absolute -Leaf) -notlike 'novo-browser-mock-*'){throw 'Unsafe mock cleanup target'}
   Remove-Item -LiteralPath $absolute -Recurse -Force
  }
 }
} finally {
 foreach($entry in @(Get-ChildItem Env:)){if(-not $saved.ContainsKey($entry.Name)){[Environment]::SetEnvironmentVariable($entry.Name,$null,'Process')}}
 foreach($name in $saved.Keys){[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
}
$results
