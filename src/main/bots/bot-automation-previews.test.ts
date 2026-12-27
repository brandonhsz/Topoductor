import { describe, expect, it } from 'vitest'
import {
  AUTOMATION_PREVIEWS_KEPT,
  automationPreviewPrompt,
  withAutomationPreview
} from './bot-automation-previews'
import { BotLookAroundStore } from './look-around/bot-look-around-store'

function memoryStore(): { store: BotLookAroundStore; saved: () => string | null } {
  let text: string | null = null
  const store = new BotLookAroundStore(
    {
      read: () => text,
      write: async (next) => {
        text = next
      }
    },
    () => undefined
  )
  return { store, saved: () => text }
}

describe('automation previews', () => {
  it('names the bot of a preview session, and nothing else', () => {
    const { store } = memoryStore()
    store.update('bot-1', (state) => ({
      state: withAutomationPreview(state, { sessionId: 's-1', automationId: 'a-1', at: 1 }),
      result: undefined
    }))
    expect(store.botOfPreview('s-1')).toBe('bot-1')
    expect(store.botOfPreview('s-2')).toBeNull()
    expect(store.botOfLook('s-1')).toBeNull()
  })

  it('keeps previews across a reload of the saved record', async () => {
    const { store, saved } = memoryStore()
    store.update('bot-1', (state) => ({
      state: withAutomationPreview(state, { sessionId: 's-1', automationId: 'a-1', at: 1 }),
      result: undefined
    }))
    await store.flushed()
    const reloaded = new BotLookAroundStore(
      { read: saved, write: async () => undefined },
      () => undefined
    )
    expect(reloaded.botOfPreview('s-1')).toBe('bot-1')
  })

  it('keeps only the newest previews', () => {
    let state: { previews?: { sessionId: string; automationId: string; at: number }[] } = {}
    for (let index = 0; index < AUTOMATION_PREVIEWS_KEPT + 5; index += 1) {
      state = withAutomationPreview(state, {
        sessionId: `s-${index}`,
        automationId: 'a',
        at: index
      })
    }
    expect(state.previews).toHaveLength(AUTOMATION_PREVIEWS_KEPT)
    expect(state.previews?.[0]?.sessionId).toBe('s-5')
  })

  it('frames the task as a read-only dry run', () => {
    const prompt = automationPreviewPrompt('Triage', 'Label new issues.')
    expect(prompt).toContain('preview run of the automation "Triage"')
    expect(prompt).toContain('read-only')
    expect(prompt.endsWith('Label new issues.')).toBe(true)
  })
})
