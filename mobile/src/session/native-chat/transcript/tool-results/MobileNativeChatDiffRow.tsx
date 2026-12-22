import { Text, View } from 'react-native'
import {
  unifiedLineNumber,
  type NativeChatEditLine
} from '../../../../../../src/shared/native-chat/tools/native-chat-edit-model'
import { nativeChatDiffCardCopy } from '../../../../source-control/review/review-notes/native-chat-diff-card-copy'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { spacing } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { MobileSyntaxSegments } from '../../../../components/code-presentation/MobileSyntaxSegments'
import { diffGutterWidth, toolStylesSheet, type toolType } from './mobile-native-chat-tool-styles'
import type { MobileDiffSegment } from './mobile-native-chat-diff-words'

// The copy button's 24 pt and its 4 pt inset, plus a gap: the top rows' text stops short of it.
const COPY_CLEARANCE = { paddingRight: 24 + spacing.xs * 2 }

export function DiffRow({
  line,
  segments,
  gutterChars,
  type,
  clearsCopy
}: {
  line: NativeChatEditLine
  segments: MobileDiffSegment[]
  gutterChars: number
  type: ReturnType<typeof toolType>['code']
  /** A top row wraps short of the copy button in the card's corner. */
  clearsCopy: boolean
}): React.JSX.Element {
  const styles = useThemedStyles(toolStylesSheet)
  const t = useMobileTranslation()
  if (line.kind === 'gap') {
    return (
      <Text style={[styles.diffGap, type]} accessibilityLabel={nativeChatDiffCardCopy(t).diffGap}>
        ⋯
      </Text>
    )
  }
  return (
    <View
      style={[
        styles.diffRow,
        line.kind === 'add' && styles.diffAddGround,
        line.kind === 'del' && styles.diffDelGround
      ]}
    >
      {gutterChars > 0 ? (
        <Text
          style={[
            styles.codeText,
            styles.diffGutter,
            type,
            { width: diffGutterWidth(gutterChars, type.fontSize) },
            line.kind === 'add' && styles.diffAddGutter,
            line.kind === 'del' && styles.diffDelGutter
          ]}
        >
          {unifiedLineNumber(line) ?? ''}
        </Text>
      ) : null}
      <Text
        style={[
          styles.codeText,
          styles.diffSign,
          type,
          line.kind === 'add' && styles.diffAddText,
          line.kind === 'del' && styles.diffDelText
        ]}
      >
        {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
      </Text>
      <Text style={[styles.codeText, styles.diffText, type, clearsCopy && COPY_CLEARANCE]}>
        {segments.length === 1 && segments[0]!.kind === 'plain' && !segments[0]!.changed ? (
          line.text
        ) : (
          <MobileSyntaxSegments
            segments={segments}
            changedStyle={line.kind === 'add' ? styles.diffAddWord : styles.diffDelWord}
          />
        )}
      </Text>
    </View>
  )
}
