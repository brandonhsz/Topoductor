// The parts of Linear's webhook payloads this cloud reads (Linear's Webhooks schema), loosely: a
// field Linear adds never fails a payload.
import { z } from 'zod'

const Person = z.looseObject({
  id: z.string(),
  name: z.string().optional(),
  email: z.string().optional(),
  avatarUrl: z.string().nullish(),
  url: z.string().optional()
})

const Team = z.looseObject({ id: z.string(), key: z.string(), name: z.string() })

// Issue, IssueChild and IssueWithDescriptionChild payloads share these.
const IssueFields = {
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  url: z.string(),
  teamId: z.string(),
  team: Team.nullish(),
  description: z.string().nullish()
}

export const LinearIssueDataSchema = z.looseObject({
  ...IssueFields,
  assigneeId: z.string().nullish(),
  projectId: z.string().nullish(),
  stateId: z.string(),
  state: z.looseObject({ id: z.string(), name: z.string(), type: z.string() }).nullish(),
  labelIds: z.array(z.string()).default([]),
  labels: z.array(z.looseObject({ id: z.string(), name: z.string() })).default([]),
  botActor: z.unknown().optional()
})

export const LinearCommentDataSchema = z.looseObject({
  id: z.string(),
  body: z.string(),
  userId: z.string().nullish(),
  user: Person.nullish(),
  issueId: z.string().nullish(),
  issue: z.looseObject(IssueFields).nullish(),
  botActor: z.unknown().optional()
})

// Data change events (Issue, Comment): what happened, by whom, to what.
export const LinearEntityEventSchema = z.looseObject({
  action: z.string(),
  type: z.string(),
  organizationId: z.string(),
  actor: z.looseObject({ id: z.string(), type: z.string().optional(), name: z.string().optional() }).nullish(),
  createdAt: z.string().optional(),
  url: z.string().optional(),
  data: z.unknown(),
  updatedFrom: z.record(z.string(), z.unknown()).nullish(),
  webhookTimestamp: z.number()
})

export const LinearAgentSessionEventSchema = z.looseObject({
  action: z.string(),
  type: z.literal('AgentSessionEvent'),
  organizationId: z.string(),
  appUserId: z.string(),
  promptContext: z.string().nullish(),
  agentSession: z.looseObject({
    id: z.string(),
    url: z.string().nullish(),
    creatorId: z.string().nullish(),
    creator: Person.nullish(),
    issue: z.looseObject(IssueFields).nullish(),
    comment: z.looseObject({ id: z.string(), body: z.string(), userId: z.string().nullish() }).nullish()
  }),
  agentActivity: z
    .looseObject({
      body: z.string().nullish(),
      content: z.looseObject({ type: z.string().optional(), body: z.string().optional() }).nullish(),
      userId: z.string().nullish(),
      user: Person.nullish(),
      signal: z.string().nullish()
    })
    .nullish(),
  webhookTimestamp: z.number()
})

export type LinearIssueData = z.infer<typeof LinearIssueDataSchema>
export type LinearCommentData = z.infer<typeof LinearCommentDataSchema>
export type LinearEntityEvent = z.infer<typeof LinearEntityEventSchema>
export type LinearAgentSessionEvent = z.infer<typeof LinearAgentSessionEventSchema>
export type LinearPerson = z.infer<typeof Person>
