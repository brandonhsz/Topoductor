import { describe, expect, it } from 'vitest'
import { createNativeChatFileHref } from '../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { remarkNativeChatMediaPathPreviews } from './native-chat-markdown-media-path-previews'

const inline = (value: string) => ({ type: 'inlineCode', value })
const text = (value: string) => ({ type: 'text', value })

describe('remarkNativeChatMediaPathPreviews', () => {
  it('previews an image named by its path in inline code, once, under its paragraph', () => {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [
            text('Captura: '),
            inline('/tmp/shots/bar.png'),
            text(', otra vez '),
            inline('/tmp/shots/bar.png'),
            text(', notas en '),
            inline('notes.png')
          ]
        }
      ]
    }
    remarkNativeChatMediaPathPreviews()(tree)
    expect(tree.children).toHaveLength(2)
    expect(tree.children[1]).toEqual({
      type: 'paragraph',
      children: [
        { type: 'image', url: createNativeChatFileHref('/tmp/shots/bar.png', 'literal'), alt: null }
      ]
    })
  })

  it('leaves replies without media paths alone', () => {
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [inline('ls -la')] }] }
    remarkNativeChatMediaPathPreviews()(tree)
    expect(tree.children).toHaveLength(1)
  })
})
