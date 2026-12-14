import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { WorkspaceCleanupRunner } from './workspace-cleanup-runner'

// Keyed by runtime: desktop main and topod each own one runner for their own repos.
const runners = new WeakMap<TopoRuntimeService, WorkspaceCleanupRunner>()
const runnerLoaders = new WeakMap<
  TopoRuntimeService,
  () => Promise<WorkspaceCleanupRunner | null>
>()

export function setWorkspaceCleanupRunner(
  runtime: TopoRuntimeService,
  runner: WorkspaceCleanupRunner
): void {
  runners.set(runtime, runner)
}

export function registerWorkspaceCleanupRunnerLoader(
  runtime: TopoRuntimeService,
  loader: () => Promise<WorkspaceCleanupRunner | null>
): void {
  runnerLoaders.set(runtime, loader)
}

export function getWorkspaceCleanupRunner(
  runtime: TopoRuntimeService
): WorkspaceCleanupRunner | undefined {
  return runners.get(runtime)
}

export function requireWorkspaceCleanupRunner(runtime: TopoRuntimeService): WorkspaceCleanupRunner {
  const runner = runners.get(runtime)
  if (!runner) {
    throw new Error('Workspace cleanup is not running on this host.')
  }
  return runner
}

export async function ensureWorkspaceCleanupRunner(
  runtime: TopoRuntimeService
): Promise<WorkspaceCleanupRunner> {
  const existing = runners.get(runtime)
  if (existing) {
    return existing
  }
  const loader = runnerLoaders.get(runtime)
  if (loader) {
    const loaded = await loader()
    if (loaded) {
      return loaded
    }
  }
  return requireWorkspaceCleanupRunner(runtime)
}
