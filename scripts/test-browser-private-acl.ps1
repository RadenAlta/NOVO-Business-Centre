$ErrorActionPreference='Stop'
$source=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'prepare-activity-browser.ps1')
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Runner parser failed'}
$names=@('New-BrowserPrivateDirectory','Assert-BrowserPrivateDirectory','Assert-PrivateTree')
$definitions=($ast.FindAll({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -cin $names},$true)|ForEach-Object {$_.Extent.Text}) -join "`n"
. ([ScriptBlock]::Create($definitions))
$root=Join-Path ([IO.Path]::GetTempPath()) ('novo-private-acl-'+[guid]::NewGuid().ToString('N'))
try {
 $private=New-BrowserPrivateDirectory ('a'*32) $root
 Assert-BrowserPrivateDirectory $private
 'PASS owner/SYSTEM protected ACL'
 [IO.File]::WriteAllText((Join-Path $private 'raw.log'),'Synthetic private diagnostic')
 Assert-PrivateTree $private
 'PASS raw file inherits restricted ACL'
 $denied=$false;try{New-BrowserPrivateDirectory ('a'*32) $root}catch{$denied=$true}
 if(-not $denied){throw 'Collision accepted'}
 'PASS existing run directory rejected without overwrite'
 $denied=$false;try{New-BrowserPrivateDirectory '../wrong' $root}catch{$denied=$true}
 if(-not $denied){throw 'Invalid run accepted'}
 'PASS invalid run ID rejected'
 $file=Join-Path $private 'raw.log';$acl=Get-Acl -LiteralPath $file
 $sid=[Security.Principal.SecurityIdentifier]::new('S-1-1-0')
 $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::Read,[Security.AccessControl.AccessControlType]::Allow))
 Set-Acl -LiteralPath $file -AclObject $acl
 $denied=$false;try{Assert-PrivateTree $private}catch{$denied=$true}
 if(-not $denied){throw 'Widened file permissions accepted'}
 'PASS widened raw file permissions rejected'
}finally{
 $absolute=[IO.Path]::GetFullPath($root);$temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
 if(-not $absolute.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $absolute -Leaf) -notlike 'novo-private-acl-*'){throw 'Unsafe cleanup target'}
 if(Test-Path -LiteralPath $absolute){Remove-Item -LiteralPath $absolute -Recurse -Force}
}
