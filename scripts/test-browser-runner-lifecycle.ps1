$ErrorActionPreference='Stop'
$source=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'prepare-activity-browser.ps1')
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Runner parser error'}
$names=@('Finish-ActivityRun','Invoke-ActivityWorker','Register-ActivityOutput','Complete-ActivityEvidence')
$definitions=($ast.FindAll({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -cin $names},$true)|ForEach-Object {$_.Extent.Text}) -join "`n"
$results=[Collections.Generic.List[string]]::new()
foreach($case in @('success','deadline','exit-failure','cleanup','writers','recovery','recovery-writers','postcheck','worktree','manifest')){
 . ([ScriptBlock]::Create($definitions.Replace('$PSScriptRoot',"'"+$PSScriptRoot+"'")))
 $workspace=Join-Path ([IO.Path]::GetTempPath()) ('novo-lifecycle-'+[guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $workspace | Out-Null
 $runDirectory=$workspace;$rawDirectory=$workspace;$runId='a'*32;$containerId='b'*64;$ports=@(4000,5173,8016)
 $job='main';$fixtureAttempted=$true;$recoveryArmed=$false;$writersStopped=$false
 $failures=[Collections.Generic.List[string]]::new();$outputPlan=[Collections.Generic.List[object]]::new();$calls=[Collections.Generic.List[string]]::new()
 function Write-ActivityEvent {param($name,$detail)$calls.Add($name)}
 function Start-AcceptanceProcess {
   $obj=[pscustomobject]@{ExitCode=$(if($case -ceq 'exit-failure'){1}else{0})}
   $obj|Add-Member ScriptMethod WaitForExit {param($ms) return ($case -cne 'deadline')}
   $obj|Add-Member ScriptMethod Dispose {}
   return $obj
 }
 function Stop-AcceptanceJob {param($j)if($case -cin @('cleanup','writers') -and $j -ceq 'main'){throw 'Mock stop failure'}}
 function Confirm-AcceptanceJobEmpty {param($j)if(($case -ceq 'writers' -and $j -ceq 'main') -or ($case -ceq 'recovery-writers' -and $j -ceq 'recovery')){throw 'Mock live writer'}}
 function Close-AcceptanceJob {}
 function Assert-RecoveryJobClosed {if($case -ceq 'writers'){throw 'Mock writer'}}
 function New-ActivityRecoveryJob {return 'recovery'}
 function Get-QaContainerId {return $containerId}
 function Invoke-ActivityProbe {if($case -ceq 'postcheck'){throw 'Mock DB check failure'};return @{syntheticResidue=0;migrations=12}}
 function Wait-AcceptancePortsReleased {}
 function Assert-ActivityWorktree {if($case -ceq 'worktree'){throw 'Mock unexpected source'}}
 try{
   if($case -cin @('deadline','exit-failure')){
     try{Invoke-ActivityWorker 'main' 'browser' @('browser-only') $workspace 600000}catch{}
     if(-not $failures.Contains($(if($case -ceq 'deadline'){'worker-deadline'}else{'worker-failure'}))){throw 'Worker failure lost'}
   }
   # Exercise actual cleanup implementation with mocked dependencies, no database invocation.
   function Invoke-ActivityWorker {param($j,$name)$calls.Add($name);if($case -ceq 'recovery'){throw 'Mock recovery failure'}}
   Finish-ActivityRun
   if($case -ceq 'success' -and ($failures.Count -or -not $writersStopped)){throw 'Successful shutdown failed'}
   if($case -ceq 'writers' -and $calls.Contains('fixture-recovery')){throw 'Recovery ran while main writers alive'}
   if($case -ceq 'recovery-writers' -and $writersStopped){throw 'Recovery writer incorrectly considered stopped'}
   if($case -cin @('cleanup','recovery','postcheck','worktree') -and -not $failures.Count){throw 'Cleanup failure masked'}
   if($case -ceq 'cleanup' -and -not $calls.Contains('fixture-recovery')){throw 'Verified shutdown did not permit scoped recovery'}
   # Finalization ordering: fail-closed return codes and post-seal source check precede terminal write.
   function Assert-PrivateTree {}
   function Write-ActivityJson {}
   function node.exe {
     $verb=$args[1];$calls.Add('protocol-'+$verb)
     $global:LASTEXITCODE=if($case -ceq 'manifest' -and $verb -ceq 'seal'){1}else{0}
     if($verb -ceq 'finish' -and $failures.Count){$global:LASTEXITCODE=1}
     return '{}'
   }
   if($case -ceq 'manifest'){$writersStopped=$true}
   Complete-ActivityEvidence
   if($case -ceq 'manifest' -and -not $failures.Contains('manifest-failure')){throw ('Manifest failure masked: '+($calls -join ',')+' failures='+($failures -join ','))}
   if($case -ceq 'recovery-writers' -and $calls.Contains('protocol-seal')){throw 'Sealed evidence while recovery writer alive'}
   if($calls.Contains('protocol-finish') -and $calls.IndexOf('protocol-finish') -lt $calls.IndexOf('protocol-seal')){throw 'Terminal before manifest'}
   $results.Add("PASS lifecycle $case")
 }finally{
   $absolute=[IO.Path]::GetFullPath($workspace);$temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
   if(-not $absolute.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $absolute -Leaf) -notlike 'novo-lifecycle-*'){throw 'Unsafe mock cleanup'}
   Remove-Item -LiteralPath $absolute -Recurse -Force
 }
}
$results
