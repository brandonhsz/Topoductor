import { githubAppConfig } from './github-app-config'

// What the hello answer lists while the GitHub app is configured: the shared verbs and refs its rules
// resolve through, replies as reviews, and every GitHub trigger and rule field this cloud matches.
const GITHUB_FEATURES = [
  'actions',
  'refs',
  'places',
  'review',
  'triggers.inThread',
  'triggers.people',
  'triggers.except',
  'triggers.own',
  'triggers.github2',
  'triggers.workflows',
  'triggers.ci_finished'
]

export function githubCloudFeatures(env: NodeJS.ProcessEnv = process.env): string[] {
  return githubAppConfig(env) ? GITHUB_FEATURES : []
}
