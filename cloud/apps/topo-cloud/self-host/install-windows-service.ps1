# Installs or updates Topo Cloud as a Windows service.
# Run elevated: install-windows-service.ps1 -ReleaseZip <zip> [-EnvFile <file>]
param(
  [Parameter(Mandatory = $true)][string]$ReleaseZip,
  [string]$EnvFile,
  [string]$Root = "$env:ProgramData\TopoCloud",
  [int]$Port = 43117
)
. (Join-Path $PSScriptRoot 'windows-service.ps1')
Assert-Elevated

$config = Join-Path $Root 'config'
$releases = Join-Path $Root 'releases'
$release = Join-Path $releases ([IO.Path]::GetFileNameWithoutExtension($ReleaseZip))
$settings = Join-Path $config 'topo-cloud.env'

Initialize-ServiceRoot $Root
New-Item -ItemType Directory -Force $config, $releases | Out-Null

if ($EnvFile) {
  if (Test-Path $settings) { throw "$settings already exists; its keys can't be replaced without losing sealed data." }
  Move-Item $EnvFile $settings
  Invoke-Checked icacls @($settings, '/reset')
}
if (-not (Test-Path $settings)) { throw 'Pass -EnvFile on the first install.' }
if (Test-Path $release) { throw "$release already exists; give each release zip a new name." }
# Not Expand-Archive: it reads the [brackets] in Next's route folders as wildcards.
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path $ReleaseZip).Path, $release)
$app = Join-Path $release 'apps\topo-cloud'
if (-not (Test-Path (Join-Path $app 'server.js'))) { throw 'The zip has no apps\topo-cloud\server.js.' }
if (-not (Test-Path (Join-Path $release 'node_modules\@libsql\win32-x64-msvc'))) {
  throw 'The zip was not built on Windows x64: it lacks the database driver this PC needs.'
}

Stop-InstalledService 'topo-cloud'
Install-ServiceUnderOwnAccount -Id 'topo-cloud' -Name 'Topo Cloud' -Root $Root `
  -Executable (Get-Command node.exe).Source -Arguments "--env-file=`"$settings`" server.js" `
  -WorkingDirectory $app -Environment @{ HOSTNAME = '127.0.0.1'; PORT = $Port } `
  -Read $config, $releases

# An unknown refresh token: only a server that reached its database answers 401.
$probe = @{
  Uri = "http://127.0.0.1:$Port/v1/desktop/auth/refresh"; Method = 'Post'; TimeoutSec = 10
  ContentType = 'application/json'; Body = '{"refreshToken":"install-check"}'; UseBasicParsing = $true
}
foreach ($attempt in 1..30) {
  Start-Sleep -Seconds 1
  try { $last = "HTTP $((Invoke-WebRequest @probe).StatusCode)" } catch {
    $last = $_.Exception.Message
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) {
      "Topo Cloud is running from $release"
      return
    }
  }
}
throw "Topo Cloud did not answer on port ${Port}: $last. See $Root\logs\topo-cloud."
