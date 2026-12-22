export const HOST_TOOLS_METHOD = 'host.tools' as const
// Hosts without it cannot say which build tools they have; callers show them as unknown.
export const HOST_TOOLS_RUNTIME_CAPABILITY = 'host.tools.v1' as const

export const HOST_TOOL_IDS = [
  'xcode',
  'ios-simulator',
  'apple-signing',
  'android-sdk',
  'docker',
  'nvidia-gpu',
  'wsl'
] as const

export type HostToolId = (typeof HOST_TOOL_IDS)[number]

export type HostTool = { id: HostToolId; version?: string }

export type HostToolsReport = {
  platform: NodeJS.Platform
  arch: string
  cpuCount: number
  memoryBytes: number
  tools: HostTool[]
}

export function formatHostTools(report: HostToolsReport): string {
  const machine = `${report.platform} ${report.arch}, ${report.cpuCount} cores, ${Math.round(report.memoryBytes / 1024 ** 3)} GB`
  const tools = report.tools.map((tool) => (tool.version ? `${tool.id} ${tool.version}` : tool.id))
  return `${machine}; tools: ${tools.join(', ') || 'none detected'}`
}
