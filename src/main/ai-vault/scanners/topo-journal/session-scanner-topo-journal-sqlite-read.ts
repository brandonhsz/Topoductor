import { existsSync } from 'node:fs'
import {
  isAiVaultAgent,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { buildTopoJournalSessionPath } from '../../../../shared/ai-vault/session-display/topo-journal-session-path'
import { extractString } from '../../../../shared/text/trimmed-string'
import { timedSqliteStatement } from '../../../native-chat/agent-session-journal/journal-read-snapshot-span'
import type SyncDatabase from '../../../sqlite/sync-database'
import { tableExists } from '../../../opencode-usage/schema-helpers'
import { asRecord } from '../../parsing/session-record-fields'
import {
  createAccumulator,
  finalizeSession,
  timestampIso,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { addDecodedSessionMessage } from '../../parsing/session-scanner-messages'
import { normalizeTitleText } from '../../parsing/session-scanner-text-normalization'
import { extractFullFirstUserPromptText } from '../../prompts/session-scanner-first-user-prompt'
import {
  captureWithTextBudget,
  OPENCODE_CAPTURE_RECORD_LIMIT
} from '../opencode/sqlite/opencode-transcript-capture-limits'
import { readOpenCodeDatabase } from '../opencode/sqlite/session-scanner-opencode-sqlite-open'
import type { DecodedSessionMessage } from '../../transcripts/session-decoded-message'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import {
<<<<<<< HEAD:src/main/ai-vault/scanners/topo-journal/session-scanner-topo-journal-sqlite-read.ts
  resolveTopoJournalRecordCwd,
  type TopoJournalCaptureValue
} from './topo-journal-sqlite-protocol'
=======
  resolveOrcaJournalRecordCwd,
  type OrcaJournalCaptureValue
} from './orca-journal-sqlite-protocol'
import { decodeStoredJournalMessage } from './session-scanner-orca-journal-message-decode'
>>>>>>> 99854207b1638e62e4d801b626913122df92a1ab:src/main/ai-vault/scanners/orca-journal/session-scanner-orca-journal-sqlite-read.ts

const PREVIEW_TURNS = 12
const VISIBLE_MESSAGE_WHERE =
  "session_id = ? AND epoch = ? AND hidden = 0 AND root = 1 AND kind = 'message' AND message_role IN ('user', 'assistant')"
const CONTEXT_CLEAR_FLOOR_SQL =
  'SELECT MAX(sequence) AS sequence FROM journal_items WHERE session_id = ? AND epoch = ? AND hidden = 0 AND context_clear = 1'

type TopoJournalReadArgs = {
  dbPath: string
  topoSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  onSnapshot?: (durationMs: number) => void
}

function latestContextClearSequence(
  db: SyncDatabase,
  sessionId: string,
  epoch: string
): number | null {
  const seq = asRecord(db.prepare(CONTEXT_CLEAR_FLOOR_SQL).get(sessionId, epoch))?.sequence
  return typeof seq === 'number' ? seq : null
}

<<<<<<< HEAD:src/main/ai-vault/scanners/topo-journal/session-scanner-topo-journal-sqlite-read.ts
function decodeStoredJournalMessage(
  db: SyncDatabase,
  hasTailTable: boolean,
  topoSessionId: string,
  epoch: string,
  raw: unknown
): DecodedSessionMessage | null {
  if (typeof raw !== 'string') {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const record = asRecord(parsed)
  const body = record ? asRecord(record.body) : null
  if (
    !record ||
    !body ||
    typeof record.itemId !== 'string' ||
    typeof record.revision !== 'number' ||
    typeof record.observedAt !== 'number' ||
    body.kind !== 'message' ||
    (body.role !== 'user' && body.role !== 'assistant') ||
    !Array.isArray(body.blocks)
  ) {
    return null
  }
  const texts: string[] = []
  for (const entry of body.blocks) {
    const block = asRecord(entry)
    if (block?.type === 'text' && typeof block.text === 'string') {
      texts.push(block.text)
    }
  }
  if (hasTailTable && body.role === 'assistant' && texts.length === 1) {
    const tailRows = db
      .prepare(
        `SELECT text FROM journal_text_tail
         WHERE session_id = ? AND epoch = ? AND item_id = ? AND seq > ? ORDER BY seq ASC`
      )
      .all(topoSessionId, epoch, record.itemId, record.revision)
    const suffix = tailRows.map((row) => String(asRecord(row)?.text ?? '')).join('')
    if (suffix) {
      texts[0] = `${texts[0]}${suffix}`
    }
  }
  const blocks: DecodedSessionBlock[] = texts
    .filter((text) => text.length > 0)
    .map((text) => ({ kind: 'text', text }))
  return blocks.length > 0
    ? { role: body.role, blocks, timestamp: timestampIso(record.observedAt) }
    : null
}

=======
>>>>>>> 99854207b1638e62e4d801b626913122df92a1ab:src/main/ai-vault/scanners/orca-journal/session-scanner-orca-journal-sqlite-read.ts
function decodedTextParts(message: DecodedSessionMessage): string[] {
  return message.blocks.flatMap((block) => (block.kind === 'text' ? [block.text] : []))
}

function readTopoJournalSessionSync(
  args: TopoJournalReadArgs & { messages?: TranscriptMessageSink }
): AiVaultSession | null {
  if (!existsSync(args.dbPath)) {
    return null
  }
  return readOpenCodeDatabase({
    dbPath: args.dbPath,
    read: (db) => {
      if (
        !tableExists(db, 'agent_session_records') ||
        !tableExists(db, 'journal_chat_state') ||
        !tableExists(db, 'journal_items')
      ) {
        return null
      }
      const hasMeta = tableExists(db, 'agent_session_store_meta')
      const forgottenFilter = hasMeta
        ? "AND NOT EXISTS (SELECT 1 FROM agent_session_store_meta AS m WHERE m.key = 'journal.forgotten-chat:' || r.session_id)"
        : ''
      const header = asRecord(
        timedSqliteStatement(args.onSnapshot, () =>
          db
            .prepare(
              `SELECT r.record_json, r.adopted_native_id, c.epoch, c.last_sequence, c.last_activity_at
               FROM agent_session_records AS r
               JOIN journal_chat_state AS c ON c.session_id = r.session_id
               WHERE r.session_id = ? AND c.epoch IS NOT NULL ${forgottenFilter}`
            )
            .get(args.topoSessionId)
        )
      )
      const recordJson = header ? extractString(header.record_json) : null
      const epoch = header ? extractString(header.epoch) : null
      if (!header || !recordJson || !epoch) {
        return null
      }
      let parsedRecord: Record<string, unknown> | null = null
      try {
        parsedRecord = asRecord(JSON.parse(recordJson))
      } catch {
        return null
      }
      const provider = parsedRecord ? extractString(parsedRecord.provider) : null
      if (!parsedRecord || !provider || !isAiVaultAgent(provider)) {
        return null
      }
      const contextFloor = latestContextClearSequence(db, args.topoSessionId, epoch)
      const floorClause = contextFloor === null ? '' : ' AND sequence > ?'
      const floorParams: readonly number[] = contextFloor === null ? [] : [contextFloor]
      const countRow = asRecord(
        timedSqliteStatement(args.onSnapshot, () =>
          db
            .prepare(
              `SELECT COUNT(*) AS n FROM journal_items WHERE ${VISIBLE_MESSAGE_WHERE}${floorClause}`
            )
            .get(args.topoSessionId, epoch, ...floorParams)
        )
      )
      const messageCount = Number(countRow?.n ?? 0)
      if (messageCount <= 0) {
        return null
      }
      const location = asRecord(parsedRecord.location)
      const cwd = resolveTopoJournalRecordCwd(
        extractString(parsedRecord.launchDirectory),
        location ? extractString(location.workspaceId) : null,
        location ? extractString(location.workspaceKind) : null,
        args.folderWorkspacePathsById
      )
      const options = asRecord(parsedRecord.options)
      const createdAt = Number(parsedRecord.createdAt ?? 0)
      const updatedAt = Number(parsedRecord.updatedAt ?? 0)
      const lastActivity = Number(header.last_activity_at ?? 0)
      const mtimeMs = Math.max(
        Number.isFinite(lastActivity) ? lastActivity : 0,
        Number.isFinite(updatedAt) ? updatedAt : 0,
        Number.isFinite(createdAt) ? createdAt : 0
      )
      const nativeId = extractString(header.adopted_native_id) ?? args.topoSessionId
      const includeAll = args.messages?.active === true
      const accumulator = createAccumulator({
        agent: provider,
        file: {
          path: buildTopoJournalSessionPath(args.dbPath, args.topoSessionId),
          mtimeMs,
          modifiedAt: new Date(mtimeMs).toISOString(),
          revision: Math.max(0, Number(header.last_sequence ?? 0))
        },
        sessionId: nativeId,
        messages: args.messages
      })
      accumulator.cwd = cwd
      accumulator.model = options ? extractString(options.model) : null
      const conversationName = extractString(parsedRecord.conversationName)
      accumulator.title = conversationName ? normalizeTitleText(conversationName) : null
      updateTimeline(accumulator, timestampIso(createdAt))
      updateTimeline(accumulator, timestampIso(mtimeMs))
      accumulator.messageCount = includeAll ? 0 : messageCount

      const hasTailTable = tableExists(db, 'journal_text_tail')
<<<<<<< HEAD:src/main/ai-vault/scanners/topo-journal/session-scanner-topo-journal-sqlite-read.ts
      const decodeRow = (payloadJson: unknown): DecodedSessionMessage | null =>
        decodeStoredJournalMessage(db, hasTailTable, args.topoSessionId, epoch, payloadJson)
=======
      // Skip empty tail reads only for the exact item in the message snapshot.
      const projection = hasTailTable
        ? `payload_json, CASE WHEN message_role = 'assistant' AND NOT EXISTS (
             SELECT 1 FROM journal_text_tail t WHERE t.session_id = journal_items.session_id
               AND t.epoch = journal_items.epoch AND t.item_id = journal_items.item_id
           ) THEN item_id END AS no_tail_id`
        : 'payload_json'
      const decodeRow = (row: unknown): DecodedSessionMessage | null =>
        decodeStoredJournalMessage(db, hasTailTable, args.orcaSessionId, epoch, asRecord(row))
>>>>>>> 99854207b1638e62e4d801b626913122df92a1ab:src/main/ai-vault/scanners/orca-journal/session-scanner-orca-journal-sqlite-read.ts

      if (includeAll) {
        const rows = timedSqliteStatement(args.onSnapshot, () =>
          db
            .prepare(
              `SELECT ${projection} FROM journal_items WHERE ${VISIBLE_MESSAGE_WHERE}${floorClause}
               ORDER BY sequence ASC, sequence_index ASC, ordinal ASC LIMIT ?`
            )
            .all(args.topoSessionId, epoch, ...floorParams, OPENCODE_CAPTURE_RECORD_LIMIT + 1)
        )
        if (rows.length > OPENCODE_CAPTURE_RECORD_LIMIT) {
          throw new Error(
            `Topo journal capture exceeded ${OPENCODE_CAPTURE_RECORD_LIMIT} messages; no partial read was published.`
          )
        }
        for (const row of rows) {
          const decoded = decodeRow(row)
          if (!decoded) {
            continue
          }
          accumulator.messageCount += 1
          if (decoded.role === 'user' && !accumulator.title) {
            accumulator.title = normalizeTitleText(decodedTextParts(decoded).join('\n'))
          }
          addDecodedSessionMessage(accumulator, decoded)
        }
      } else {
        const fullPrompt = args.fullFirstUserPrompt === true
        if (!accumulator.title || fullPrompt) {
          const userRows = timedSqliteStatement(args.onSnapshot, () =>
            db
              .prepare(
                `SELECT payload_json FROM journal_items
                 WHERE session_id = ? AND epoch = ? AND hidden = 0 AND root = 1
                   AND kind = 'message' AND message_role = 'user'${floorClause}
                 ORDER BY sequence ASC, sequence_index ASC, ordinal ASC LIMIT 5`
              )
              .all(args.topoSessionId, epoch, ...floorParams)
          )
          for (const row of userRows) {
            const decoded = decodeRow(row)
            const parts = decoded ? decodedTextParts(decoded) : []
            if (parts.some((part) => part.trim())) {
              const joined = parts.join('\n')
              accumulator.title ??= normalizeTitleText(joined)
              if (fullPrompt) {
                accumulator.firstUserPrompt = extractFullFirstUserPromptText(joined)
              }
              break
            }
          }
        }
        const tailRows = timedSqliteStatement(args.onSnapshot, () =>
          db
            .prepare(
              `SELECT ${projection} FROM journal_items WHERE ${VISIBLE_MESSAGE_WHERE}${floorClause}
               ORDER BY sequence DESC, sequence_index DESC, ordinal DESC LIMIT ?`
            )
            .all(args.topoSessionId, epoch, ...floorParams, PREVIEW_TURNS)
        )
        if (messageCount > tailRows.length) {
          accumulator.previewMessagesTruncated = true
        }
        for (const row of tailRows.toReversed()) {
          const decoded = decodeRow(row)
          if (decoded) {
            addDecodedSessionMessage(accumulator, decoded, { seedFirstUserPrompt: false })
          }
        }
      }
      const session = finalizeSession(accumulator, args.platform)
      return session && { ...session, resumeCommand: '' }
    }
  })
}

export const parseTopoJournalSqliteSession = (args: TopoJournalReadArgs): AiVaultSession | null =>
  readTopoJournalSessionSync(args)

export function captureTopoJournalSqliteSession(
  args: Omit<TopoJournalReadArgs, 'fullFirstUserPrompt'>
): TopoJournalCaptureValue {
  const { result, messages } = captureWithTextBudget('Topo journal', (sink) =>
    readTopoJournalSessionSync({ ...args, messages: sink })
  )
  return { session: result, messages }
}
