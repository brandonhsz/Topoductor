// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { attachRemoteDesktopClipboard, isClipboardChord } from './remote-desktop-clipboard'

function setup(isMac: boolean, clipboard = 'local text') {
  const fake = Object.assign(new EventTarget(), {
    clipboardPasteFrom: vi.fn(),
    sendKey: vi.fn()
  })
  const screen = document.createElement('div')
  const canvas = document.createElement('canvas')
  screen.append(canvas)
  const canvasKeys = vi.fn()
  canvas.addEventListener('keydown', canvasKeys)
  const bridge = { readText: vi.fn(async () => clipboard), writeText: vi.fn(async () => {}) }
  const controller = new AbortController()
  attachRemoteDesktopClipboard(fake, screen, controller.signal, bridge, isMac)
  return { fake, canvas, canvasKeys, bridge }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('attachRemoteDesktopClipboard', () => {
  it('copies remote clipboard text locally', () => {
    const { fake, bridge } = setup(false)
    fake.dispatchEvent(new CustomEvent('clipboard', { detail: { text: 'from remote' } }))
    expect(bridge.writeText).toHaveBeenCalledWith('from remote')
  })

  it('pushes the local clipboard and sends Ctrl+V for Cmd+V on macOS', async () => {
    const { fake, canvas, canvasKeys } = setup(true)
    canvas.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyV', metaKey: true, bubbles: true })
    )
    await flush()
    expect(canvasKeys).not.toHaveBeenCalled()
    expect(fake.clipboardPasteFrom).toHaveBeenCalledWith('local text')
    expect(fake.sendKey.mock.calls).toEqual([
      [0xffeb, 'MetaLeft', false],
      [0xffec, 'MetaRight', false],
      [0xffe3, 'ControlLeft', true],
      [0x76, 'KeyV'],
      [0xffe3, 'ControlLeft', false]
    ])
  })

  it('keeps the held Ctrl on Windows/Linux and skips an unchanged clipboard', async () => {
    const { fake, canvas } = setup(false)
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'ControlLeft', bubbles: true }))
    for (let i = 0; i < 2; i++) {
      canvas.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyV', ctrlKey: true, bubbles: true })
      )
      await flush()
    }
    expect(fake.clipboardPasteFrom).toHaveBeenCalledTimes(1)
    expect(fake.sendKey.mock.calls).toEqual([
      [0x76, 'KeyV'],
      [0x76, 'KeyV']
    ])
  })
})

describe('isClipboardChord', () => {
  it('maps only the platform copy/paste chords', () => {
    expect(
      isClipboardChord({ code: 'KeyC', metaKey: true, ctrlKey: false, altKey: false }, true)
    ).toBe(true)
    expect(
      isClipboardChord({ code: 'KeyC', metaKey: false, ctrlKey: true, altKey: false }, false)
    ).toBe(false)
    expect(
      isClipboardChord({ code: 'KeyV', metaKey: false, ctrlKey: true, altKey: false }, true)
    ).toBe(false)
  })
})
