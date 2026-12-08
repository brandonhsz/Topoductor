import React, { createContext, useContext } from 'react'
import { isMermaidFence, isMermaidPre, renderMermaidFence } from './comment-mermaid-fence'
import type { DocumentCodeBlockRenderer } from './comment-markdown-element-renderers'
import type { Element } from 'hast'
import { isTrustedCompactImageSrc } from './comment-markdown-trusted-image-src'
import {
  isMarkdownCarouselLanguage,
  parseMarkdownImageCarousel,
  type MarkdownCarouselImage
} from '../../../../shared/markdown/markdown-carousel'
import { MarkdownImageCarousel } from '@/components/editor/document-images/MarkdownImageCarousel'
import { getMarkdownPreviewTreeText } from '@/components/editor/markdown-preview/render-tree/markdown-preview-tree-content'

import {
  CommentMarkdownMermaidContext,
  CommentMarkdownMermaidSourceContext
} from './comment-markdown-mermaid-policy'

export type CommentMarkdownCarouselImageRenderer = (image: MarkdownCarouselImage) => React.ReactNode
export const CommentMarkdownCarouselImageContext =
  createContext<CommentMarkdownCarouselImageRenderer | null>(null)

const diagramClassName =
  'my-3 min-w-0 max-w-full overflow-x-auto rounded-md border border-border/60 p-3 [&_.mermaid-block]:min-w-0 [&_.mermaid-block_pre]:my-0 [&_.mermaid-block_pre]:max-h-80 [&_.mermaid-block_pre]:max-w-full [&_.mermaid-block_pre]:overflow-x-auto [&_.mermaid-block_pre]:rounded-md [&_.mermaid-block_pre]:bg-accent [&_.mermaid-block_pre]:p-3 [&_.mermaid-block_pre]:font-mono [&_.mermaid-block_pre]:text-[12px]'

/** Top-level block nodes use local lines; retain their whole-document start offset. */
export const CommentMarkdownBlockLineContext = createContext(1)

export function CommentMarkdownDocumentCode({
  className,
  children
}: {
  className?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const renderMermaid = useContext(CommentMarkdownMermaidContext)
  const keepSource = useContext(CommentMarkdownMermaidSourceContext)
  if (renderMermaid && !keepSource && isMermaidFence(className)) {
    return renderMermaidFence(children, diagramClassName)
  }
  return (
    <code className="rounded bg-accent px-1.5 py-0.5 font-mono text-[0.92em] [overflow-wrap:anywhere]">
      {children}
    </code>
  )
}

export function CommentMarkdownDocumentPre({
  children,
  renderCodeBlock,
  renderDefaultCarouselImage,
  node
}: {
  children?: React.ReactNode
  renderCodeBlock?: DocumentCodeBlockRenderer
  renderDefaultCarouselImage?: CommentMarkdownCarouselImageRenderer
  node?: Element
}): React.JSX.Element {
  const renderMermaid = useContext(CommentMarkdownMermaidContext)
  const keepSource = useContext(CommentMarkdownMermaidSourceContext)
  const blockStartLine = useContext(CommentMarkdownBlockLineContext)
  const customCarouselImage = useContext(CommentMarkdownCarouselImageContext)
  if (renderMermaid && !keepSource && isMermaidPre(children)) {
    return <>{children}</>
  }
  const child = React.Children.toArray(children)[0]
  const language = React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)
    ? child.props.className?.match(/(?:^|\s)language-([^\s]+)/)?.[1]
    : undefined
  const blockLine = node?.position?.start.line
  if (renderMermaid && isMarkdownCarouselLanguage(language)) {
    const parsedCode = node?.children[0]
    const rawSource =
      parsedCode?.type === 'element'
        ? getMarkdownPreviewTreeText(parsedCode, false)
        : React.isValidElement<{ children?: React.ReactNode }>(child)
          ? String(child.props.children ?? '')
          : ''
    const images = parseMarkdownImageCarousel(rawSource)
    // https and trusted compact sources are exactly what the comment URL transform keeps on <img>.
    const renderCarouselImage =
      customCarouselImage ??
      (renderDefaultCarouselImage &&
      images?.every(
        (image) => /^https?:\/\//i.test(image.src) || isTrustedCompactImageSrc(image.src)
      )
        ? renderDefaultCarouselImage
        : null)
    if (images && renderCarouselImage) {
      return <MarkdownImageCarousel images={images} renderImage={renderCarouselImage} />
    }
  }
  // Render as a component so its hooks cannot join this early-returning component’s hook order.
  const CodeBlock = renderCodeBlock
  const code = CodeBlock ? (
    <CodeBlock
      language={language}
      sourceLine={blockLine === undefined ? undefined : blockStartLine + blockLine - 1}
    >
      {children}
    </CodeBlock>
  ) : (
    <pre className="my-3 max-h-80 max-w-full overflow-x-auto rounded-md bg-accent p-3 font-mono text-[12px]">
      {children}
    </pre>
  )
  return keepSource &&
    isMermaidPre(children) &&
    React.isValidElement<{ children?: React.ReactNode }>(child)
    ? renderMermaidFence(child.props.children, diagramClassName, code, renderMermaid)
    : code
}
