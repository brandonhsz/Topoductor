import { win32 } from 'node:path'
import { windowsInstallLockPath } from '../../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import {
  windowsServeLogPath,
  windowsServeTaskDir,
  windowsServeTaskName,
  WINDOWS_SERVE_SCRIPT_ENV
} from '../../../../shared/remote-runtime/serve-supervisor/windows-serve-task'
import type { ServeServiceSpec } from './serve-service-unit'

/** Ten-second waits: with 60 of them, ten minutes, as long as an install lock may hold. */
const MAX_WAITS = 60

/** Quote for a batch file: `%` expands even inside quotes, and a quote cannot be escaped. */
function batchQuote(value: string): string {
  if (/["\r\n\0]/.test(value)) {
    throw new Error(`Cannot write this value to a Windows service script: ${value}`)
  }
  return `"${value.replace(/%/g, '%%')}"`
}

export function renderWindowsServeTask(input: {
  localAppDataRoot: string
  userDataPath: string
  argv: string[]
}): ServeServiceSpec {
  const name = windowsServeTaskName(input.userDataPath)
  const dir = windowsServeTaskDir(input.localAppDataRoot)
  const unitPath = win32.join(dir, `${name}.cmd`)
  const logPath = windowsServeLogPath(unitPath)
  const assign = (key: string, value: string): string => `set ${batchQuote(`${key}=${value}`)}`
  // Absolute system paths: a broken user PATH must not stop the service.
  const content = `@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "SYS=%SystemRoot%\\System32"
"%SYS%\\chcp.com" 65001 >nul
${assign('TOPO_USER_DATA_PATH', input.userDataPath)}
${assign('TOPO', input.argv[0])}
${assign('LOG', logPath)}
${assign('LOCK', windowsInstallLockPath(input.localAppDataRoot))}
set "${WINDOWS_SERVE_SCRIPT_ENV}=%~f0"
set /a WAITS=0

:wait
rem An install replaces the command below; starting it now would lock those files.
if not exist "%TOPO%" goto hold
if not exist "%LOCK%" goto start
set "INSTALLER="
set /p INSTALLER=<"%LOCK%"
if not defined INSTALLER goto start
"%SYS%\\tasklist.exe" /nh /fi "PID eq %INSTALLER%" | "%SYS%\\find.exe" "%INSTALLER%" >nul || goto start

:hold
set /a WAITS+=1
if %WAITS% leq ${MAX_WAITS} goto pause
if exist "%TOPO%" goto start
>>"%LOG%" echo [serve] The Topo app this service starts is gone; stopping until the next sign-in.
exit /b 1

:start
rem The supervisor opens the log: a handle from cmd would lock it for as long as a terminal lives.
set /a WAITS=0
"%TOPO%" ${input.argv.slice(1).map(batchQuote).join(' ')} >nul 2>&1
if %ERRORLEVEL% equ 0 exit /b 0

:pause
"%SYS%\\ping.exe" -n 11 127.0.0.1 >nul
goto wait
`.replace(/\n/g, '\r\n')
  return {
    manager: 'task-scheduler',
    name,
    unitPath,
    logPath,
    content
  }
}

const xml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** conhost's headless mode runs the script without a console window on the user's desktop. */
export function renderWindowsServeTaskXml(
  spec: Pick<ServeServiceSpec, 'name' | 'unitPath'>,
  userSid: string
): string {
  // Task defaults would end it after 72 hours, stop it on battery, and run it below normal priority.
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Topo server (topo serve --supervise)</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${xml(userSid)}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(userSid)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>%SystemRoot%\\System32\\conhost.exe</Command>
      <Arguments>--headless %SystemRoot%\\System32\\cmd.exe /d /c ${xml(win32.basename(spec.unitPath))}</Arguments>
      <WorkingDirectory>${xml(win32.dirname(spec.unitPath))}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`
}
