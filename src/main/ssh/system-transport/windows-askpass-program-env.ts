import { win32 } from 'node:path'

/**
 * ssh.exe mangles non-ASCII in SSH_ASKPASS, so such a launcher goes by name on a PATH that starts with
 * its folder. Windows looks in ssh's own folder and the system ones first; the last variable takes
 * the current folder out of that search. Null when PATH cannot hold the folder.
 */
export function windowsAskpassProgramEnv(launcherPath: string): NodeJS.ProcessEnv | null {
  if (/^[\x20-\x7e]+$/.test(launcherPath)) {
    return { SSH_ASKPASS: launcherPath }
  }
  const folder = win32.dirname(launcherPath)
  if (folder.includes(win32.delimiter)) {
    return null
  }
  const pathName = Object.keys(process.env).find((name) => name.toLowerCase() === 'path') ?? 'PATH'
  return {
    SSH_ASKPASS: win32.basename(launcherPath),
    [pathName]: [folder, process.env[pathName]].filter(Boolean).join(win32.delimiter),
    NoDefaultCurrentDirectoryInExePath: '1'
  }
}
