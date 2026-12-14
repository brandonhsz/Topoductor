/** Standalone compiled `topod` executable names used by zero-Node distribution slots. */
export const TOPOD_STANDALONE_POSIX_EXECUTABLE = 'topod'
export const TOPOD_STANDALONE_WINDOWS_EXECUTABLE = 'topod.exe'

export function topodStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? TOPOD_STANDALONE_WINDOWS_EXECUTABLE
    : TOPOD_STANDALONE_POSIX_EXECUTABLE
}
