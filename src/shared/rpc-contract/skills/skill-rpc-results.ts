import type {
  BundledSkillInstallResult,
  BundledSkillPlan
} from '../../skills/bundled/bundled-skill-plan'
import type {
  SkillDeletePlan,
  SkillDeleteResult
} from '../../skills/deletion/skill-delete-contract'
import type { AgentSkillShareOperation } from '../../skills/sharing/agent-skill-sharing-contract'

export type SkillRpcResults = {
  'skills.autoUpdateBundledTopo': BundledSkillInstallResult
  'skills.delete': SkillDeleteResult
  'skills.executeBundledTopo': BundledSkillInstallResult
  'skills.planBundledTopo': BundledSkillPlan
  'skills.previewDelete': SkillDeletePlan
  'skills.share': AgentSkillShareOperation
  'skills.uploadChunk': { acknowledgedOffset: number }
}
