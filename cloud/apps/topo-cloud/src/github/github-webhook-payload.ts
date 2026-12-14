// The parts of GitHub's webhook payloads the event mapping reads. GitHub's bodies are trusted as
// signed; these name the fields, they don't validate them.

export type GitHubUser = {
  id: number
  login: string
  type?: string
  avatar_url?: string
}

type ViaGitHubApp = { performed_via_github_app?: unknown }

export type GitHubIssue = ViaGitHubApp & {
  number: number
  title: string
  body?: string | null
  html_url: string
  user?: GitHubUser | null
  pull_request?: unknown
}

export type GitHubComment = ViaGitHubApp & {
  id: number
  body?: string | null
  html_url: string
  user?: GitHubUser | null
}

export type GitHubPullRequest = {
  number: number
  title: string
  body?: string | null
  html_url: string
  merged?: boolean
  user?: GitHubUser | null
  head: { ref: string; sha: string; repo?: { id: number } | null }
  base: { ref: string; repo?: { id: number } | null }
}

export type GitHubReview = {
  id: number
  state?: string | null
  body?: string | null
  html_url: string
  user?: GitHubUser | null
}

type PullRequestNumbers = { pull_requests?: { number: number }[] }

export type GitHubCheckRun = PullRequestNumbers & {
  head_sha: string
  name: string
  conclusion: string
  html_url?: string
  completed_at?: string | null
}

export type GitHubCheckSuite = PullRequestNumbers & { head_sha?: string }

export type GitHubWorkflowRun = PullRequestNumbers & {
  id: number
  name: string
  conclusion?: string | null
  html_url?: string
  head_sha: string
  head_branch?: string | null
  run_number?: number
  run_attempt?: number
  updated_at?: string
}

export type GitHubDeploymentStatus = {
  id?: number
  state?: string
  environment?: string
  target_url?: string | null
  log_url?: string | null
  description?: string | null
}

export type GitHubSecurityAlert = {
  number?: number
  html_url?: string
  security_advisory?: { summary?: string; severity?: string }
  dependency?: { package?: { name?: string } }
  rule?: { id?: string; description?: string; severity?: string; security_severity_level?: string }
  secret_type?: string
  secret_type_display_name?: string
}

export type GitHubWebhookPayload = {
  action?: string
  installation?: { id?: number }
  repository?: { id?: number; full_name?: string }
  sender?: GitHubUser
  issue?: GitHubIssue
  comment?: GitHubComment
  pull_request?: GitHubPullRequest
  review?: GitHubReview
  label?: { name?: string }
  assignee?: { id?: number } | null
  requested_reviewer?: { id?: number }
  changes?: { base?: unknown }
  check_run?: GitHubCheckRun
  check_suite?: GitHubCheckSuite
  workflow_run?: GitHubWorkflowRun
  deployment_status?: GitHubDeploymentStatus
  deployment?: { environment?: string }
  alert?: GitHubSecurityAlert
  // status events
  state?: string
  sha?: string
  context?: string
  target_url?: string | null
  updated_at?: string
}
