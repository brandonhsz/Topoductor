import { Pressable } from 'react-native'
import type { NativeChatEditFile } from '../../../../../../src/shared/native-chat/tools/native-chat-edit-model'
import { nativeChatDiffCardCopy } from '../../../../source-control/review/review-notes/native-chat-diff-card-copy'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { toolStylesSheet, toolType } from './mobile-native-chat-tool-styles'
import { DiffRow } from './MobileNativeChatDiffCard'

// A closed edit's glance: its first changed lines, plain.
const PREVIEW_LINES = 3

/** The first changed lines, drawn plain under a closed card; tapping opens the whole diff. */
export function MobileNativeChatDiffCardPreview({
  file,
  fontScale,
  onOpen
}: {
  file: NativeChatEditFile
  fontScale: number
  onOpen: () => void
}): React.JSX.Element | null {
  const styles = useThemedStyles(toolStylesSheet)
  const t = useMobileTranslation()
  const type = toolType(fontScale).code
  const lines = file.lines
    .filter((line) => line.kind === 'add' || line.kind === 'del')
    .slice(0, PREVIEW_LINES)
  if (lines.length === 0) {
    return null
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={nativeChatDiffCardCopy(t).showDiff}
      onPress={onOpen}
      style={({ pressed }) => [styles.codeBox, styles.diffBody, pressed && pressedStyle]}
    >
      {lines.map((line) => (
        <DiffRow
          key={`${line.kind}:${line.oldLineNumber}:${line.newLineNumber}`}
          line={line}
          segments={[{ text: line.text, kind: 'plain', changed: false }]}
          gutterChars={0}
          type={type}
          clearsCopy={false}
        />
      ))}
    </Pressable>
  )
}
