Set-StrictMode -Version Latest
function Get-Qa013015Selection {
  param($Manifest)
  $expected = @('202611200013_catering_vendor_fees','202611200014_funding_categories_ledger','202611200015_financing_procurement')
  if ($Manifest.scope -cne '013-015-only' -or @($Manifest.migrations).Count -ne 16 -or ($Manifest.applyNames -join '|') -cne ($expected -join '|') -or $Manifest.excludedName -cne '202611200016_backup_catalogue') { throw 'Unapproved migration scope.' }
  if ((@($Manifest.migrations)[12..14].name -join '|') -cne ($expected -join '|') -or $Manifest.migrations[15].name -cne $Manifest.excludedName) { throw 'Invalid migration order.' }
  if (@($Manifest.migrations.name | Select-Object -Unique).Count -ne 16) { throw 'Duplicate migration name.' }
  foreach ($m in $Manifest.migrations) { if ($m.name -cnotmatch '^\d{12}_[a-z0-9_]+$' -or $m.sha256 -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid reviewed migration metadata.' } }
  return @($Manifest.migrations)[0..14]
}
function Assert-Qa013015Review {
  param($Result,$Manifest,[ValidateSet('Before','After')]$Phase)
  foreach ($key in $Manifest.identity.PSObject.Properties.Name) { if ($Result.identity.$key -cne $Manifest.identity.$key) { throw 'QA identity mismatch.' } }
  if ($Result.executionRole -cne 'novo_qa' -or $Result.excluded016Pending -ne $true) { throw 'Execution role or excluded migration mismatch.' }
  $count = if ($Phase -eq 'Before') {12} else {15}
  $status = if ($Phase -eq 'Before') {'QA_013_015_PREFLIGHT_PASS'} else {'QA_013_015_POSTCHECK_PASS'}
  if ($Result.status -cne $status -or @($Result.history).Count -ne $count) { throw 'Migration status/history mismatch.' }
  for ($i=0; $i -lt $count; $i++) { $h=$Result.history[$i]; $m=$Manifest.migrations[$i]; if ($h.migration_name -cne $m.name -or $h.checksum -cne $m.sha256 -or $h.finished -ne $true -or $h.rolled_back -ne $false) { throw 'Applied checksum or state mismatch.' } }
  $pending = if ($Phase -eq 'Before') {@($Manifest.applyNames) + @($Manifest.excludedName)} else {@($Manifest.excludedName)}
  if (($Result.pending -join '|') -cne ($pending -join '|')) { throw 'Unexpected pending migration set.' }
  if ($Phase -eq 'Before' -and $Result.readyForMigration -ne $true) { throw 'Preflight not ready.' }
  if ($Result.permissions[0].usage -ne $true -or $Result.permissions[0].create_objects -ne $true -or @($Result.ownership).Count -ne 7 -or @($Result.ownership | Where-Object {-not $_.owns -and -not $Result.permissions[0].rolsuper}).Count -ne 0) {throw 'Execution role lacks DDL permission/ownership.'}
}
function Assert-Qa013015SnapshotRecord {
  param($Record,$Manifest,[string]$ArchiveSha256)
  if ($ArchiveSha256 -cnotmatch '^[a-fA-F0-9]{64}$' -or $Record.format -cne 'NOVO_QA_SNAPSHOT_V1' -or $Record.archiveType -cne 'pg_dump_custom' -or $Record.archiveSha256 -ine $ArchiveSha256 -or $Record.complete -ne $true) { throw 'Snapshot verification record mismatch.' }
  foreach ($key in $Manifest.identity.PSObject.Properties.Name) { if ($Record.identity.$key -cne $Manifest.identity.$key) { throw 'Snapshot belongs to another database.' } }
  $date=[datetimeoffset]::MinValue
  $timestamp=$Record.capturedAt
  # ConvertFrom-Json may produce DateTime; avoid culture-dependent implicit string coercion.
  if ($timestamp -is [datetime] -or $timestamp -is [datetimeoffset]) {$timestamp=$timestamp.ToString('o',[Globalization.CultureInfo]::InvariantCulture)}
  if (-not [datetimeoffset]::TryParse($timestamp,[ref]$date) -or @($Record.migrationHistory).Count -ne 12) { throw 'Snapshot timestamp/history invalid.' }
  for ($i=0; $i -lt 12; $i++) { if ($Record.migrationHistory[$i].name -cne $Manifest.migrations[$i].name -or $Record.migrationHistory[$i].sha256 -cne $Manifest.migrations[$i].sha256) { throw 'Snapshot is not bound to the approved 12-migration baseline.' } }
}
# The marker denotes resources allocated by the pinned snapshot adapter, not external input.
function Test-Qa013015SnapshotLeaseOwner {
  param($Value)
  if ($null -eq $Value -or $Value -is [array]) {return $false}
  $tag=$Value.PSObject.Properties['Kind']
  return ($null -ne $tag -and $tag.Value -ceq 'NOVO_QA_SNAPSHOT_LEASE_V1')
}
function Assert-Qa013015SnapshotLease {
  param($Lease)
  if (-not (Test-Qa013015SnapshotLeaseOwner $Lease)) {throw 'Snapshot adapter must return exactly one owned lease.'}
  foreach ($name in @('Record','Sha256','Stream','RecordStream','Directory')) {
    $property=$Lease.PSObject.Properties[$name]
    if ($null -eq $property -or $null -eq $property.Value) {throw 'Snapshot lease contract is incomplete.'}
  }
  if ($Lease.Stream -isnot [IO.Stream] -or $Lease.RecordStream -isnot [IO.Stream] -or -not $Lease.Stream.CanRead -or -not $Lease.RecordStream.CanRead -or [object]::ReferenceEquals($Lease.Stream,$Lease.RecordStream)) {throw 'Snapshot lease must own two distinct open readable streams.'}
}
function Close-Qa013015SnapshotLease {
  param($Lease)
  if ($null -eq $Lease) {return}
  if (-not (Test-Qa013015SnapshotLeaseOwner $Lease)) {throw 'Cannot release an unowned snapshot value.'}
  $seen=[Collections.Generic.HashSet[IO.Stream]]::new()
  $errors=[Collections.Generic.List[Exception]]::new()
  foreach ($name in @('Stream','RecordStream')) {
    $property=$Lease.PSObject.Properties[$name]
    if ($null -eq $property -or $null -eq $property.Value) {continue} # Partial acquisition cleanup.
    if ($property.Value -isnot [IO.Stream]) {$errors.Add([InvalidOperationException]::new('Invalid owned stream type.'));continue}
    if ($seen.Add($property.Value)) {try {$null=$property.Value.Dispose()} catch {$errors.Add($_.Exception)}}
  }
  if ($errors.Count) {throw [AggregateException]::new('Snapshot stream cleanup failed.',[Exception[]]$errors.ToArray())}
}
function Invoke-Qa013015Workflow {
  param([ValidateSet('Preflight','Apply')]$Mode='Preflight',[bool]$ConfirmExplicitApproval=$false,[bool]$ConfirmSnapshotReviewed=$false,$Manifest,[hashtable]$Operations)
  $selected=@(Get-Qa013015Selection $Manifest)
  if ($Mode -eq 'Apply' -and (-not $ConfirmExplicitApproval -or -not $ConfirmSnapshotReviewed)) { throw 'Explicit user authorization and reviewed snapshot required.' }
  $before=& $Operations.Review 'Before'
  Assert-Qa013015Review $before $Manifest Before
  if ($Mode -eq 'Preflight') { return [pscustomobject]@{status='PREFLIGHT_PASS_NOT_EXECUTED';applied=12;approvedPending=@($Manifest.applyNames);excludedPending=$Manifest.excludedName;snapshotRequired=$true} }
  $owned=@(); $primary=$null; $cleanupErrors=[Collections.Generic.List[object]]::new()
  try {
    $values=@(& $Operations.VerifySnapshot)
    $owned=@($values | Where-Object {Test-Qa013015SnapshotLeaseOwner $_})
    if ($values.Count -ne 1) {throw 'Snapshot adapter returned multiple/no values; expected exactly one lease.'}
    $snapshot=$values[0]
    Assert-Qa013015SnapshotLease $snapshot
    Assert-Qa013015SnapshotRecord $snapshot.Record $Manifest $snapshot.Sha256
    $stage=& $Operations.Stage $selected
    if (($stage.names -join '|') -cne ($selected.name -join '|') -or @($stage.names).Count -ne 15) { throw 'Staging must contain exactly 001-015; 016 forbidden.' }
    $null=& $Operations.VerifyStage $stage $selected
    $last=& $Operations.Review 'Before'
    Assert-Qa013015Review $last $Manifest Before
    $null=& $Operations.Deploy $stage
    $after=& $Operations.Review 'After'
    Assert-Qa013015Review $after $Manifest After
    $result=[pscustomobject]@{status='QA_013_015_APPLIED_POSTCHECK_PASS';applied=15;excludedPending=$Manifest.excludedName;stage=$stage.path;integration='NOT_RUN'}
  } catch {$primary=$_}
  finally {
    foreach ($lease in $owned) {try {$null=& $Operations.ReleaseSnapshot $lease} catch {$cleanupErrors.Add($_)}}
  }
  if ($null -ne $primary) {
    if ($cleanupErrors.Count) {
      $primary.Exception.Data['QaSnapshotCleanupFailureCount']=$cleanupErrors.Count
      Write-Warning 'Snapshot cleanup also failed; the original operation error is preserved.'
    }
    throw $primary
  }
  if ($cleanupErrors.Count) {throw 'Snapshot cleanup failed; no successful result emitted.'}
  return $result
}
