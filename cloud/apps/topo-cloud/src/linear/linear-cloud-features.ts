import { linearConfig } from './linear-config'

// What a hello answer lists while Linear is on: rules' runs answer on their issue, rules name people
// (from=, except=) and Linear projects (project=), and bots act through the actions route.
const LINEAR_FEATURES = [
  'triggers.inThread',
  'triggers.people',
  'triggers.except',
  'triggers.project',
  'actions'
]

export function linearCloudFeatures(env: NodeJS.ProcessEnv = process.env): string[] {
  return linearConfig(env) ? LINEAR_FEATURES : []
}
