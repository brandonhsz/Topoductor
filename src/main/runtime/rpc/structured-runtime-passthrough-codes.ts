import { RECIPE_VM_REFUSAL_CODES } from '../../../shared/remote-runtime/recipe-vm-wake'
import { SKILL_INSTALL_RPC_ERROR_CODE } from '../../../shared/skills/installation/skill-install-failure'
import { HARNESS_FLOW_ERROR_CODES } from '../../../shared/harness/harness-flow-errors'
import { AGENT_LAUNCH_SURFACE_UNAVAILABLE_CODE } from '../../../shared/agent-launch/contracts/agent-launch-surface'
import { CONNECTOR_ACT_ERROR_CODES } from '../../../shared/connector-action-contract'
import { BOTS_DISABLED_CODE } from '../../../shared/bots-switch'
import { ORCHESTRATION_SESSION_CALLER_ERROR_CODES } from '../../../shared/orchestration/orchestration-session-caller-codes'
import { ORCHESTRATION_FEDERATION_ERROR_CODES } from '../../../shared/orchestration/orchestration-federation-error-codes'
import { RETRY_NOT_REPLAYABLE_CODE } from '../../../shared/orchestration/orchestration-retry-request-id'
import { ARTIFACT_SHARING_DISABLED_CODE } from '../../../shared/artifacts/artifact-sharing-gate'
import { ARTIFACT_RATE_LIMITED_CODE } from '../../../shared/artifacts/artifacts'
import { AGENT_SKILL_SHARING_DISABLED_CODE } from '../../../shared/skills/sharing/agent-skill-sharing-gate'
import { SHARING_UNAVAILABLE_ON_HOST_CODE } from '../../../shared/remote-runtime/host-status/sharing-unavailable-on-host'
import {
  AGENT_SKILL_NOT_SHAREABLE_CODE,
  AGENT_SKILL_SELECTOR_AMBIGUOUS_CODE,
  AGENT_SKILL_SELECTOR_NOT_FOUND_CODE,
  AGENT_SKILL_SHARING_BLOCKED_BY_TEAM_CODE,
  AGENT_SKILL_SHARING_BUSY_CODE,
  AGENT_SKILL_BUNDLE_NAME_TAKEN_CODE,
  AGENT_SKILL_SHARING_UNSUPPORTED_ENVIRONMENT_CODE
} from '../../../shared/skills/sharing/agent-skill-sharing-contract'
import { PLUGIN_CLI_ERROR_CODES } from '../../../shared/plugins/approval/plugin-cli-approval'
import { GIT_DIFF_TOO_LARGE_CODE } from '../../../shared/git/diff/git-diff-transport-budget'
import { AUTOMATION_OWNER_CONFLICT_CODES } from '../../../shared/automations/ownership/automation-owner-conflict'
import { ARCHIVE_HOOK_FAILED_REMOVAL_CODE } from '../../../shared/worktree/removal/archive-hook-removal-gate'
import { NESTED_WORKER_DEPTH_EXCEEDED_CODE } from '../../../shared/orchestration/workers/nested-worker-depth'
import { PROJECT_RUNTIME_REPAIR_REQUIRED_CODE } from '../../../shared/execution-host/project-runtime-repair-message'
import {
  WORKTREE_CREATE_COLLISION_CODE,
  WORKTREE_CREATE_EXACT_NAME_TAKEN_CODE
} from '../../../shared/new-workspace/worktree-create-collision'
import { ACCOUNTS_MANAGED_BY_DESKTOP_ERROR_CODE } from '../../../shared/agent-launch/startup/host-account-launch-env'

// Runtime errors with a stable `code` property that pass through as that code.
export const STRUCTURED_RUNTIME_PASSTHROUGH_CODES: ReadonlySet<string> = new Set([
  ...CONNECTOR_ACT_ERROR_CODES,
  ...RECIPE_VM_REFUSAL_CODES,
  WORKTREE_CREATE_COLLISION_CODE,
  WORKTREE_CREATE_EXACT_NAME_TAKEN_CODE,
  AGENT_LAUNCH_SURFACE_UNAVAILABLE_CODE,
  ACCOUNTS_MANAGED_BY_DESKTOP_ERROR_CODE,
  'worktree_id_requires_full_path',
  // A workspace selector's choices ride in data; a plain Error('selector_ambiguous') keeps the bare code.
  'selector_ambiguous',
  // A refused worker-start names its flag in data; a plain Error('selector_not_found') keeps the bare code.
  'selector_not_found',
  'wsl_distro_stopped',
  'run_not_found',
  'run_home_unreachable',
  'run_required',
  'stable_pane_required',
  'consumer_fenced',
  'task_not_found',
  'task_not_startable',
  'inject_rejected',
  'dispatch_not_found',
  'dispatch_run_mismatch',
  'task_run_mismatch',
  'terminal_not_found',
  // This live agent session never had a terminal; terminal_handle_stale would falsely imply one died.
  'terminal_unsupported_for_agent_session',
  'recipient_ambiguous',
  'recipient_run_mismatch',
  'recipient_unreachable',
  'recipient_busy',
  'dispatch_inactive',
  // Names the send that reaches the sender instead.
  'bot_reply_not_yours',
  // Its start failed before an agent ran, so there is no output to read.
  'worker_never_started',
  'worker_identity_changed',
  'cursor_invalid',
  'cursor_dispatch_mismatch',
  'source_changed',
  'transcript_required',
  // A released worker's original transcript or chat is gone, or it never had one.
  'archive_unavailable',
  ...ORCHESTRATION_FEDERATION_ERROR_CODES,
  'dispatch_capability_invalid',
  'agent_unconfigured',
  'worker_prompt_too_large',
  'terminal_worktree_mismatch',
  'terminal_is_coordinator',
  // Another open Dispatch holds the terminal; data names it and says no effects were applied.
  'terminal_busy',
  'agent_prompt_composer_not_empty',
  // The user chose Keep open; only they can undo it, so a coordinator must not retry blindly.
  'terminal_kept_open',
  'worker_cannot_coordinate_own_run',
  'worker_cannot_take_over_run',
  'request_mismatch',
  'mutation_ledger_full',
  // A replay-only retry that could not replay was refused; the CLI reports the original timeout.
  RETRY_NOT_REPLAYABLE_CODE,
  'legacy_read_only',
  'orchestration_migration_required',
  'operation_unknown',
  // A re-made pairing: work through the earlier one is not recovered, so the caller is told plainly.
  'server_pairing_changed',
  'dispatch_preamble_undelivered',
  'question_not_found',
  'answer_conflict',
  // A worker's permission prompt: only a person allows; Topo answers chat prompts only, while open.
  'approval_requires_person',
  'approval_not_open',
  'approval_option_missing',
  'approval_refused',
  'stale_delivery',
  'invalid_argument',
  'incompatible_runtime',
  // Preserve archive-hook failure so callers can retry, waive or skip it (#19334).
  ARCHIVE_HOOK_FAILED_REMOVAL_CODE,
  // Paired-only method refusal must match the mobile transport allowlist's forbidden code.
  'forbidden',
  NESTED_WORKER_DEPTH_EXCEEDED_CODE,
  PROJECT_RUNTIME_REPAIR_REQUIRED_CODE,
  GIT_DIFF_TOO_LARGE_CODE,
  ARTIFACT_SHARING_DISABLED_CODE,
  // The reset time and limit ride in data; the message already names them for people.
  ARTIFACT_RATE_LIMITED_CODE,
  AGENT_SKILL_SHARING_DISABLED_CODE,
  BOTS_DISABLED_CODE,
  SHARING_UNAVAILABLE_ON_HOST_CODE,
  AGENT_SKILL_NOT_SHAREABLE_CODE,
  AGENT_SKILL_SELECTOR_AMBIGUOUS_CODE,
  AGENT_SKILL_SELECTOR_NOT_FOUND_CODE,
  AGENT_SKILL_SHARING_BLOCKED_BY_TEAM_CODE,
  AGENT_SKILL_SHARING_BUSY_CODE,
  AGENT_SKILL_BUNDLE_NAME_TAKEN_CODE,
  AGENT_SKILL_SHARING_UNSUPPORTED_ENVIRONMENT_CODE,
  SKILL_INSTALL_RPC_ERROR_CODE,
  ...PLUGIN_CLI_ERROR_CODES,
  // Keep owner conflicts distinct so clients can choose reload, re-adopt or stop offering the action.
  ...Object.values(AUTOMATION_OWNER_CONFLICT_CODES),
  ...Object.values(ORCHESTRATION_SESSION_CALLER_ERROR_CODES),
  // Agents editing flows retry on a conflict instead of parsing the message.
  ...HARNESS_FLOW_ERROR_CODES
])
