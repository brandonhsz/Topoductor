# Puts Topo Cloud's public name in front of the service: HTTPS and private DNS for the tailnet, and
# the login-only gate that Tailscale Funnel serves to the login door (login-door/).
# Run elevated, after install-windows-service.ps1:
#   install-windows-front.ps1 -CloudHost cloud.example.com
param(
  [Parameter(Mandatory = $true)][string]$CloudHost,
  [string]$Root = "$env:ProgramData\TopoCloud",
  [int]$CloudPort = 43117,
  [int]$GatePort = 43118,
  [int]$AcmePort = 43119,
  [int]$FunnelPort = 8443,
  # Let's Encrypt's staging directory while trying things out: production allows few failures.
  [string]$AcmeDirectory = 'https://acme-v02.api.letsencrypt.org/directory'
)
. (Join-Path $PSScriptRoot 'windows-service.ps1')
Assert-Elevated

$tailnetIp = tailscale ip -4
if ($LASTEXITCODE -ne 0 -or -not $tailnetIp) { throw 'Tailscale is not connected on this PC.' }

$front = Join-Path $Root 'front'
$dns = Join-Path $Root 'dns'
$certificates = Join-Path $Root 'front-data'
Initialize-ServiceRoot $Root
New-Item -ItemType Directory -Force $front, $dns, $certificates | Out-Null

function Install-Program([string]$Url, [string]$Sha256, [string]$Folder, [string]$Exe) {
  if (Test-Path (Join-Path $Folder $Exe)) { return }
  $zip = Join-Path $Folder 'download.zip'
  Save-VerifiedDownload $Url $Sha256 $zip
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $Folder)
  Remove-Item $zip
}
Install-Program 'https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_windows_amd64.zip' `
  'AD93112D335EE687100C4C9F11BCED16CA590377976B7FE7883882B9E797E472' $front 'caddy.exe'
Install-Program 'https://github.com/coredns/coredns/releases/download/v1.15.0/coredns_1.15.0_windows_amd64.zip' `
  '873A0A73EDBA0930C05EC58F4C62CF1E6D19A4564A38E7914BD305E15912F52B' $dns 'coredns.exe'

# The login door must send the same key (wrangler pages secret put DOOR_KEY).
$doorEnv = Join-Path $front 'door.env'
if (-not (Test-Path $doorEnv)) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  Set-Content $doorEnv "DOOR_KEY=$(-join ($bytes | ForEach-Object { $_.ToString('x2') }))" -Encoding ASCII
}

Stop-InstalledService 'topo-cloud-front'
Stop-InstalledService 'topo-cloud-dns'
Copy-Item (Join-Path $PSScriptRoot 'Caddyfile') $front -Force
Copy-Item (Join-Path $PSScriptRoot 'Corefile') $dns -Force

$settings = @{
  CLOUD_HOST = $CloudHost; TAILNET_IP = $tailnetIp; CLOUD_PORT = $CloudPort; GATE_PORT = $GatePort
  ACME_PORT = $AcmePort; ACME_DIRECTORY = $AcmeDirectory; XDG_DATA_HOME = $certificates
  XDG_CONFIG_HOME = $certificates
}
# Both listen on the tailnet address, which exists only once Tailscale is up.
Install-ServiceUnderOwnAccount -Id 'topo-cloud-front' -Name 'Topo Cloud HTTPS' -Root $Root `
  -Executable (Join-Path $front 'caddy.exe') `
  -Arguments "run --config Caddyfile --adapter caddyfile --envfile door.env" `
  -WorkingDirectory $front -Environment $settings -DependsOn 'Tailscale' -Read $front -Write $certificates
Install-ServiceUnderOwnAccount -Id 'topo-cloud-dns' -Name 'Topo Cloud DNS' -Root $Root `
  -Executable (Join-Path $dns 'coredns.exe') -Arguments '-conf Corefile' `
  -WorkingDirectory $dns -Environment @{ CLOUD_HOST = $CloudHost; TAILNET_IP = $tailnetIp } `
  -DependsOn 'Tailscale' -Read $dns

# Windows can ask every adapter's DNS at once and take the public answer; the hosts file always wins.
$hosts = "$env:SystemRoot\System32\drivers\etc\hosts"
if (-not (Select-String -Path $hosts -SimpleMatch " $CloudHost" -Quiet)) {
  Add-Content $hosts "`r`n$tailnetIp $CloudHost" -Encoding ASCII
}

Invoke-Checked tailscale @('funnel', '--bg', "--https=$FunnelPort", "http://127.0.0.1:$GatePort")
"Topo Cloud answers https://$CloudHost inside the tailnet at $tailnetIp."
"The login door forwards to this PC's Funnel address on port $FunnelPort, with the key in $doorEnv."
