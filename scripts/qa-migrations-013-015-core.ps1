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
  if (-not [datetimeoffset]::TryParse($Record.capturedAt,[ref]$date) -or @($Record.migrationHistory).Count -ne 12) { throw 'Snapshot timestamp/history invalid.' }
  for ($i=0; $i -lt 12; $i++) { if ($Record.migrationHistory[$i].name -cne $Manifest.migrations[$i].name -or $Record.migrationHistory[$i].sha256 -cne $Manifest.migrations[$i].sha256) { throw 'Snapshot is not bound to the approved 12-migration baseline.' } }
}
function Invoke-Qa013015Workflow {
  param([ValidateSet('Preflight','Apply')]$Mode='Preflight',[bool]$ConfirmExplicitApproval=$false,[bool]$ConfirmSnapshotReviewed=$false,$Manifest,[hashtable]$Operations)
  $selected=@(Get-Qa013015Selection $Manifest)
  if ($Mode -eq 'Apply' -and (-not $ConfirmExplicitApproval -or -not $ConfirmSnapshotReviewed)) { throw 'Explicit user authorization and reviewed snapshot required.' }
  $before=& $Operations.Review 'Before'
  Assert-Qa013015Review $before $Manifest Before
  if ($Mode -eq 'Preflight') { return [pscustomobject]@{status='PREFLIGHT_PASS_NOT_EXECUTED';applied=12;approvedPending=@($Manifest.applyNames);excludedPending=$Manifest.excludedName;snapshotRequired=$true} }
  $snapshot=$null
  try {
    $snapshot=& $Operations.VerifySnapshot
    Assert-Qa013015SnapshotRecord $snapshot.Record $Manifest $snapshot.Sha256
    $stage=& $Operations.Stage $selected
    if (($stage.names -join '|') -cne ($selected.name -join '|') -or @($stage.names).Count -ne 15) { throw 'Staging must contain exactly 001-015; 016 forbidden.' }
    & $Operations.VerifyStage $stage $selected
    $last=& $Operations.Review 'Before'
    Assert-Qa013015Review $last $Manifest Before
    & $Operations.Deploy $stage
    $after=& $Operations.Review 'After'
    Assert-Qa013015Review $after $Manifest After
    $result=[pscustomobject]@{status='QA_013_015_APPLIED_POSTCHECK_PASS';applied=15;excludedPending=$Manifest.excludedName;stage=$stage.path;integration='NOT_RUN'}
  } finally { if ($null -ne $snapshot) { & $Operations.ReleaseSnapshot $snapshot } }
  return $result
}
