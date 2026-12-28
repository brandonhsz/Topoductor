# Windows services that start at boot with nobody signed in, each under its own virtual account.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Assert-Elevated {
  $identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this from an elevated PowerShell.'
  }
}

function Invoke-Checked([string]$File, [string[]]$Arguments) {
  & $File @Arguments | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "$File $($Arguments[0]) failed with exit code $LASTEXITCODE" }
}

function Save-VerifiedDownload([string]$Url, [string]$Sha256, [string]$Path) {
  if (Test-Path $Path) { return }
  $download = "$Path.download"
  Invoke-WebRequest $Url -OutFile $download -UseBasicParsing
  if ((Get-FileHash $download -Algorithm SHA256).Hash -ne $Sha256) {
    Remove-Item $download
    throw "$Url does not match its pinned checksum."
  }
  Move-Item $download $Path
}

# Administrators and SYSTEM only; each service's account gets just what it needs afterwards.
function Initialize-ServiceRoot([string]$Root) {
  New-Item -ItemType Directory -Force $Root | Out-Null
  Invoke-Checked icacls @($Root, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F')
}

function Stop-InstalledService([string]$Id) {
  $installed = Get-Service $Id -ErrorAction SilentlyContinue
  if ($installed) {
    Stop-Service $Id
    $installed.WaitForStatus('Stopped', '00:00:30')
  }
}

# Installs or updates service $Id and starts it. $Read and $Write are the folders its account may use.
function Install-ServiceUnderOwnAccount {
  param(
    [string]$Id, [string]$Name, [string]$Root, [string]$Executable, [string]$Arguments,
    [string]$WorkingDirectory, [hashtable]$Environment = @{}, [string]$DependsOn,
    [string[]]$Read = @(), [string[]]$Write = @()
  )
  $service = Join-Path $Root 'service'
  $logs = Join-Path $Root "logs\$Id"
  $wrapper = Join-Path $service "$Id.exe"
  New-Item -ItemType Directory -Force $service, $logs | Out-Null
  Save-VerifiedDownload 'https://github.com/winsw/winsw/releases/download/v2.15.0/WinSW.NET462.exe' `
    'EBE20E08107B2BB0B27125D22AEE432018B1A55F33FB2F4D9ACC678328D0515B' $wrapper

  $xml = { param($text) [Security.SecurityElement]::Escape($text) }
  $variables = ($Environment.GetEnumerator() | Sort-Object Name | ForEach-Object {
      "  <env name=`"$($_.Name)`" value=`"$(& $xml "$($_.Value)")`" />"
    }) -join "`n"
  $depend = if ($DependsOn) { "  <depend>$DependsOn</depend>" }
  @"
<service>
  <id>$Id</id>
  <name>$Name</name>
  <description>$Name</description>
  <executable>$Executable</executable>
  <arguments>$(& $xml $Arguments)</arguments>
  <workingdirectory>$WorkingDirectory</workingdirectory>
$variables
$depend
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="10 sec" />
  <logpath>$logs</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>5120</sizeThreshold>
    <keepFiles>3</keepFiles>
  </log>
</service>
"@ | Set-Content (Join-Path $service "$Id.xml") -Encoding UTF8

  if (-not (Get-Service $Id -ErrorAction SilentlyContinue)) {
    Invoke-Checked $wrapper @('install')
    # A virtual account: no password, no rights beyond the folders granted here.
    Invoke-Checked sc.exe @('config', $Id, 'obj=', "NT SERVICE\$Id")
  }
  $account = "NT SERVICE\$Id"
  Invoke-Checked icacls @($Root, '/grant', "${account}:(RX)")
  foreach ($folder in @($service) + $Read) { Invoke-Checked icacls @($folder, '/grant', "${account}:(OI)(CI)RX") }
  foreach ($folder in @($logs) + $Write) { Invoke-Checked icacls @($folder, '/grant', "${account}:(OI)(CI)M") }
  Start-Service $Id
}
