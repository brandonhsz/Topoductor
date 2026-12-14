import { describe, expect, it } from 'vitest'
import {
  isPluginDeclarativeImageDataUrl,
  PLUGIN_IMAGE_DATA_URL_MAX_LENGTH
} from './plugin-declarative-content-props'

describe('declarative image data URLs', () => {
  it('takes inline PNG, JPEG and WebP data URLs within the size cap', () => {
    expect(isPluginDeclarativeImageDataUrl('data:image/webp;base64,UklGRg==')).toBe(true)
    expect(isPluginDeclarativeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
    expect(isPluginDeclarativeImageDataUrl('data:image/png,raw')).toBe(false)
    expect(
      isPluginDeclarativeImageDataUrl(
        `data:image/png;base64,${'A'.repeat(PLUGIN_IMAGE_DATA_URL_MAX_LENGTH)}`
      )
    ).toBe(false)
  })
})
