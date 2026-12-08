import { gzipSync } from 'node:zlib'

/** Prefix bootstrap variables so payload scripts cannot shadow them. */
export function selfExtractingPowerShellScript(script: string): string {
  const payload = gzipSync(Buffer.from(script, 'utf-8'), { level: 9 }).toString('base64')
  return [
    `$TopoScriptBytes = [Convert]::FromBase64String('${payload}')`,
    '$TopoScriptMemory = New-Object System.IO.MemoryStream -ArgumentList (,$TopoScriptBytes)',
    '$TopoScriptGzip = New-Object System.IO.Compression.GZipStream -ArgumentList $TopoScriptMemory, ([System.IO.Compression.CompressionMode]::Decompress)',
    '$TopoScriptReader = New-Object System.IO.StreamReader -ArgumentList $TopoScriptGzip, ([System.Text.Encoding]::UTF8)',
    '$TopoScriptText = $TopoScriptReader.ReadToEnd()',
    '$TopoScriptReader.Dispose()',
    'Invoke-Expression $TopoScriptText'
  ].join('\n')
}
