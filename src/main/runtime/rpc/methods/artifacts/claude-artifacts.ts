import { defineMethod } from '../../core'
import {
  ClaudeArtifactsChangesParams,
  ClaudeArtifactsDeleteParams,
  ClaudeArtifactsGetParams,
  ClaudeArtifactsListParams,
  ClaudeArtifactsRegisterPastedParams,
  ClaudeArtifactsViewParams
} from '../../../../../shared/rpc-contract/claude-artifacts-params'

export const CLAUDE_ARTIFACT_METHODS = [
  defineMethod({
    name: 'artifacts.claude.list',
    permission: 'workspace',
    share: 'not-shared',
    params: ClaudeArtifactsListParams,
    handler: (params, { runtime }) => runtime.listClaudeArtifacts(params)
  }),
  defineMethod({
    name: 'artifacts.claude.get',
    permission: 'workspace',
    share: 'not-shared',
    params: ClaudeArtifactsGetParams,
    handler: (params, { runtime }) => runtime.getClaudeArtifact(params.id)
  }),
  defineMethod({
    name: 'artifacts.claude.view',
    permission: 'workspace',
    share: 'not-shared',
    params: ClaudeArtifactsViewParams,
    handler: (params, { runtime }) => runtime.viewClaudeArtifact(params)
  }),
  defineMethod({
    name: 'artifacts.claude.changes',
    permission: 'workspace',
    share: 'not-shared',
    params: ClaudeArtifactsChangesParams,
    handler: (params, { runtime }) => runtime.claudeArtifactChanges(params)
  }),
  defineMethod({
    name: 'artifacts.claude.registerPasted',
    permission: 'workspace',
    share: 'not-shared',
    params: ClaudeArtifactsRegisterPastedParams,
    handler: (params, { runtime }) => runtime.registerPastedClaudeArtifact(params)
  }),
  defineMethod({
    name: 'artifacts.claude.delete',
    permission: 'workspace',
    share: 'not-shared',
    params: ClaudeArtifactsDeleteParams,
    handler: (params, { runtime }) => runtime.deleteClaudeArtifact(params)
  })
]
