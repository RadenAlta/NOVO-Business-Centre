# Actual VerifySnapshot/ReleaseSnapshot bodies, real synthetic files and a fake archive process.
# No native process, Docker/SQL connection, real snapshot or migration is invoked.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'qa-migrations-013-015-core-streamfix.ps1')
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../docs/qa-migrations-013-015.review.json') -Raw | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Diagnostics;
namespace NovoQaStreamFixture {
  public class Buffer : MemoryStream {
    public bool Closed;
    protected override void Dispose(bool disposing) { Closed=true; base.Dispose(disposing); }
  }
  public sealed class FakeProcess : IDisposable {
    public static string Listing;
    public static int ExpectedBytes;
    public static bool FailDispose;
    public ProcessStartInfo StartInfo {get;set;}
    public Buffer Input = new Buffer();
    public StreamWriter StandardInput {get;}
    public StringReader StandardOutput {get;}
    public StringReader StandardError {get;}
    public int ExitCode {get{return 0;}}
    public bool HasExited {get{return Input.Closed || Input.Length>=ExpectedBytes;}}
    public FakeProcess() {
      StandardInput=new StreamWriter(Input);
      StandardOutput=new StringReader(Listing);
      StandardError=new StringReader("");
    }
    public bool Start(){return true;}
    public void Kill(bool tree){Input.Dispose();}
    public void WaitForExit(){}
    public void Dispose(){StandardInput.Dispose();StandardOutput.Dispose();StandardError.Dispose();if(FailDispose)throw new IOException("SYNTHETIC_PROCESS_CLEANUP");}
  }
  public sealed class ThrowOnDispose : MemoryStream {
    public bool Closed;
    protected override void Dispose(bool disposing){Closed=true;base.Dispose(disposing);throw new IOException("SYNTHETIC_STREAM_CLEANUP");}
  }
}
'@
function Get-Adapter([string]$Path,[string]$Name,[switch]$FakeProcess) {
  $errors=$null;$tokens=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile($Path,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw 'Adapter parser error'}
  $table=$ast.Find({param($n) $n -is [Management.Automation.Language.HashtableAst] -and @($n.KeyValuePairs | Where-Object {$_.Item1.Extent.Text -eq 'VerifySnapshot'}).Count -eq 1},$true)
  $pair=@($table.KeyValuePairs | Where-Object {$_.Item1.Extent.Text -eq $Name})[0]
  $body=$pair.Item2.Find({param($n) $n -is [Management.Automation.Language.ScriptBlockExpressionAst]},$true).ScriptBlock.Extent.Text
  $body=$body.Substring(1,$body.Length-2)
  if($FakeProcess){
    if(-not $body.Contains('[Diagnostics.Process]::new()')){throw 'Fake process seam changed; review test.'}
    $body=$body.Replace('[Diagnostics.Process]::new()','[NovoQaStreamFixture.FakeProcess]::new()').Replace("[Diagnostics.ProcessStartInfo]::new((Get-Command docker.exe).Source)","[Diagnostics.ProcessStartInfo]::new('SYNTHETIC_NOT_EXECUTED')")
  }
  return [scriptblock]::Create($body)
}
$oldVerify=Get-Adapter (Join-Path $PSScriptRoot 'apply-qa-migrations-013-015.ps1') VerifySnapshot -FakeProcess
$verify=Get-Adapter (Join-Path $PSScriptRoot 'apply-qa-migrations-013-015-streamfix.ps1') VerifySnapshot -FakeProcess
$release=Get-Adapter (Join-Path $PSScriptRoot 'apply-qa-migrations-013-015-streamfix.ps1') ReleaseSnapshot
$oldRelease=Get-Adapter (Join-Path $PSScriptRoot 'apply-qa-migrations-013-015.ps1') ReleaseSnapshot
$legacyErrors=$null;$legacyTokens=$null
$legacyAst=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'qa-migrations-013-015-core.ps1'),[ref]$legacyTokens,[ref]$legacyErrors)
if($legacyErrors.Count){throw 'Legacy parser failed'}
$legacyFunction=$legacyAst.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-Qa013015Workflow'},$true)
. ([scriptblock]::Create($legacyFunction.Extent.Text.Replace('function Invoke-Qa013015Workflow','function Invoke-Qa013015WorkflowLegacy')))
# Mock only the OS private-path/ACL boundary, not hash/header/record/stream validation.
function Assert-PrivateQaFile([string]$Path){return Get-Item -LiteralPath $Path}
$script:passed=0
function Check([string]$Name,[scriptblock]$Test){& $Test;$script:passed++;Write-Output "PASS $Name"}
function Assert([bool]$Condition,[string]$Message='Assertion failed'){if(-not $Condition){throw $Message}}
function Closed([string]$Path){$f=[IO.File]::Open($Path,'Open','ReadWrite','None');$f.Dispose()}
function Reset-SyntheticFiles {
  [NovoQaStreamFixture.FakeProcess]::FailDispose=$false
  [NovoQaStreamFixture.FakeProcess]::Listing="; dbname: novo_test`n; Dumped from database version: 17.12`n1; 1 1 TABLE public _prisma_migrations novo_qa`n"
  [IO.File]::WriteAllBytes($SnapshotPath,[Text.Encoding]::UTF8.GetBytes('PGDMP synthetic fixture; not a PostgreSQL backup'))
  [NovoQaStreamFixture.FakeProcess]::ExpectedBytes=[int](Get-Item -LiteralPath $SnapshotPath).Length
  $script:SnapshotSha256=(Get-FileHash -LiteralPath $SnapshotPath -Algorithm SHA256).Hash
  $record=[pscustomobject]@{format='NOVO_QA_SNAPSHOT_V1';archiveType='pg_dump_custom';archiveSha256=$SnapshotSha256;complete=$true;capturedAt='2026-11-21T00:00:00Z';identity=$manifest.identity;migrationHistory=@($manifest.migrations)[0..11]}
  [IO.File]::WriteAllText($SnapshotRecordPath,($record | ConvertTo-Json -Depth 12))
}
function Review([int]$Count){
  return [pscustomobject]@{status=if($Count -eq 12){'QA_013_015_PREFLIGHT_PASS'}else{'QA_013_015_POSTCHECK_PASS'};identity=$manifest.identity;executionRole='novo_qa';excluded016Pending=$true;history=@(for($i=0;$i -lt $Count;$i++){[pscustomobject]@{migration_name=$manifest.migrations[$i].name;checksum=$manifest.migrations[$i].sha256;finished=$true;rolled_back=$false}});pending=if($Count -eq 12){@($manifest.applyNames)+@($manifest.excludedName)}else{@($manifest.excludedName)};readyForMigration=($Count -eq 12);permissions=@([pscustomobject]@{usage=$true;create_objects=$true;rolsuper=$false});ownership=@(1..7|ForEach-Object{[pscustomobject]@{owns=$true}})}
}
function Operations {
  return @{
    Review={param($phase) if($phase -eq 'After'){Review 15}else{Review 12}}
    VerifySnapshot={& $verify}
    Stage={param($selected) [pscustomobject]@{path='SYNTHETIC_STAGE';names=@($selected.name)}}
    VerifyStage={param($stage,$selected)}
    Deploy={param($stage) $script:deploys++}
    ReleaseSnapshot={param($snapshot) & $release $snapshot}
  }
}
$temp=Join-Path ([IO.Path]::GetTempPath()) ('novo-snapshot-stream-unit-'+[guid]::NewGuid().ToString('N'))
try {
  New-Item -ItemType Directory -Path $temp | Out-Null
  $SnapshotPath=Join-Path $temp 'SYNTHETIC_NOT_A_REAL_BACKUP.bin'
  $SnapshotRecordPath=Join-Path $temp 'SYNTHETIC_NOT_A_REAL_RECORD.json'
  Check 'reproduces CLR VoidTaskResult success-stream pollution' {
    $a=[IO.MemoryStream]::new([byte[]](1,2));$b=[IO.MemoryStream]::new()
    try{$copy=$a.CopyToAsync($b);$values=@($copy.GetAwaiter().GetResult());Assert ($values.Count -eq 1 -and $values[0].GetType().FullName -eq 'System.Threading.Tasks.VoidTaskResult')}finally{$a.Dispose();$b.Dispose()}
  }
  Check 'actual old VerifySnapshot emits array; Stream lookup fails under StrictMode' {
    Reset-SyntheticFiles;$values=@(& $oldVerify)
    try {
      Assert ($values.Count -eq 2) 'Expected leaked task value plus legacy receipt'
      Assert ($values[0].GetType().FullName -eq 'System.Threading.Tasks.VoidTaskResult')
      $caught=$null;try{$null=$values.Stream}catch{$caught=$_}
      Assert ($null -ne $caught -and $caught.Exception.Message -match 'Stream')
    }finally{foreach($value in $values){foreach($name in @('Stream','RecordStream')){$p=$value.PSObject.Properties[$name];if($null -ne $p -and $p.Value -is [IO.Stream]){$p.Value.Dispose()}}}}
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'actual fixed VerifySnapshot returns exactly one complete readable lease' {
    Reset-SyntheticFiles;$values=@(& $verify)
    Assert ($values.Count -eq 1);$lease=$values[0]
    try{Assert-Qa013015SnapshotLease $lease;Assert ($lease.Stream.CanRead -and $lease.RecordStream.CanRead)}finally{& $release $lease}
    Assert (-not $lease.Stream.CanRead -and -not $lease.RecordStream.CanRead)
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'actual legacy core reproduces cleanup Stream error masking the contract failure' {
    Reset-SyntheticFiles;$script:deploys=0;$script:legacyValues=@();$ops=Operations
    $ops.VerifySnapshot={$script:legacyValues=@(& $oldVerify);return $script:legacyValues}
    $ops.ReleaseSnapshot={param($snapshot) & $oldRelease $snapshot}
    try {
      $caught=$null;try{Invoke-Qa013015WorkflowLegacy -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $ops|Out-Null}catch{$caught=$_}
      Assert ($null -ne $caught -and $caught.Exception.Message -match "property 'Stream'")
      Assert ($script:deploys -eq 0 -and $script:legacyValues.Count -eq 2)
      $first=$null;try{$null=$script:legacyValues.Record}catch{$first=$_}
      Assert ($null -ne $first -and $first.Exception.Message -match "property 'Record'")
    } finally {foreach($v in $script:legacyValues){foreach($n in @('Stream','RecordStream')){$p=$v.PSObject.Properties[$n];if($null -ne $p -and $p.Value -is [IO.Stream]){$p.Value.Dispose()}}}}
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'actual ReleaseSnapshot is idempotent and emits no success-stream values' {
    Reset-SyntheticFiles;$lease=& $verify
    Assert (@(& $release $lease).Count -eq 0);Assert (@(& $release $lease).Count -eq 0)
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'actual VerifySnapshot bad hash preserves validation error and closes both files' {
    Reset-SyntheticFiles;$SnapshotSha256='0'*64;$caught=$null;try{& $verify | Out-Null}catch{$caught=$_}
    Assert ($null -ne $caught -and $caught.Exception.Message -match 'checksum mismatch')
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'actual invalid record JSON closes both streams' {
    Reset-SyntheticFiles;[IO.File]::WriteAllText($SnapshotRecordPath,'not JSON');$caught=$null;try{& $verify|Out-Null}catch{$caught=$_}
    Assert ($null -ne $caught -and $caught.Exception.Message -notmatch "property 'Stream'")
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'partial acquisition failure closes archive stream without masking record-open error' {
    Reset-SyntheticFiles;$locked=[IO.File]::Open($SnapshotRecordPath,'Open','Read','None')
    try{$caught=$null;try{& $verify|Out-Null}catch{$caught=$_};Assert ($null -ne $caught -and $caught.Exception.Message -notmatch "property 'Stream'");Closed $SnapshotPath}finally{$locked.Dispose()}
    Closed $SnapshotRecordPath
  }
  Check 'archive validation error survives additional process cleanup failure' {
    Reset-SyntheticFiles;[NovoQaStreamFixture.FakeProcess]::Listing='invalid listing';[NovoQaStreamFixture.FakeProcess]::FailDispose=$true
    $caught=$null;try{& $verify|Out-Null}catch{$caught=$_}
    Assert ($null -ne $caught -and $caught.Exception.Message -match 'archive listing/identity invalid')
    Assert ($caught.Exception.Data['QaArchiveProcessCleanupFailed'] -eq $true)
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'actual fixed Verify/Core/Release compose through a mocked successful workflow' {
    Reset-SyntheticFiles;$script:deploys=0;$ops=Operations
    $result=@(Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $ops)
    Assert ($result.Count -eq 1 -and $result[0].applied -eq 15 -and $result[0].excludedPending -eq $manifest.excludedName)
    Assert ($script:deploys -eq 1);Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'polluted adapter output fails before deploy but releases its owned lease' {
    Reset-SyntheticFiles;$script:deploys=0;$ops=Operations;$ops.VerifySnapshot={'unexpected diagnostic';& $verify}
    $caught=$null;try{Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $ops|Out-Null}catch{$caught=$_}
    Assert ($null -ne $caught -and $caught.Exception.Message -match 'expected exactly one lease');Assert ($script:deploys -eq 0)
    Closed $SnapshotPath;Closed $SnapshotRecordPath
  }
  Check 'primary error retained when first Dispose fails, second stream still closes, no PASS emitted' {
    Reset-SyntheticFiles;$script:deploys=0;$ops=Operations
    $throwing=[NovoQaStreamFixture.ThrowOnDispose]::new();$second=[IO.MemoryStream]::new([byte[]](1,2))
    $lease=[pscustomobject]@{Kind='NOVO_QA_SNAPSHOT_LEASE_V1';Record=(Get-Content -LiteralPath $SnapshotRecordPath -Raw|ConvertFrom-Json);Sha256=$SnapshotSha256;Stream=$throwing;RecordStream=$second;Directory=$temp}
    $ops.VerifySnapshot={$lease};$ops.VerifyStage={throw 'SYNTHETIC_PRIMARY_STAGE_ERROR'}
    $emitted=[Collections.Generic.List[object]]::new();$caught=$null
    try{Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $ops|ForEach-Object{$emitted.Add($_)}}catch{$caught=$_}
    Assert ($null -ne $caught -and $caught.Exception.Message -eq 'SYNTHETIC_PRIMARY_STAGE_ERROR')
    Assert ($caught.Exception.Data['QaSnapshotCleanupFailureCount'] -eq 1)
    Assert ($throwing.Closed -and -not $second.CanRead -and $emitted.Count -eq 0 -and $script:deploys -eq 0)
  }
  Check 'incomplete owned lease fails contract and releases any acquired stream' {
    $script:deploys=0;$ops=Operations;$partial=[IO.MemoryStream]::new([byte[]](1,2));$lease=[pscustomobject]@{Kind='NOVO_QA_SNAPSHOT_LEASE_V1';Stream=$partial};$ops.VerifySnapshot={$lease}
    $caught=$null;try{Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $ops|Out-Null}catch{$caught=$_}
    Assert ($null -ne $caught -and $caught.Exception.Message -match 'contract is incomplete');Assert (-not $partial.CanRead -and $script:deploys -eq 0)
  }
}finally{
  $resolved=[IO.Path]::GetFullPath($temp)
  if([IO.Path]::GetDirectoryName($resolved).TrimEnd('\') -cne [IO.Path]::GetTempPath().TrimEnd('\') -or -not [IO.Path]::GetFileName($resolved).StartsWith('novo-snapshot-stream-unit-')){throw 'Unsafe synthetic temp cleanup'}
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
Write-Output "Snapshot stream checks: $script:passed PASS; PowerShell $($PSVersionTable.PSVersion); no native process or DB operation."
