import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet } from '../../theme/themed-styles'

/** The desktop sections More and Workflows open: cards with a body, a mono excerpt and pill actions. */
export const homeSectionStylesSheet = themedStyleSheet((colors) => ({
  content: { paddingHorizontal: spacing.lg },
  card: {
    backgroundColor: colors.sheetGroup,
    borderRadius: radii.surface,
    padding: spacing.lg,
    gap: spacing.sm,
    marginBottom: spacing.md
  },
  askCard: { borderWidth: 1, borderColor: colors.agentQuestion },
  cardTitle: { ...type.rowTitle, fontWeight: '600', color: colors.textPrimary },
  cardBody: { ...type.body, color: colors.textSecondary },
  cardMeta: { ...type.meta, color: colors.textMuted },
  excerpt: {
    ...type.codeDense,
    color: colors.textSecondary,
    backgroundColor: colors.bgBase,
    borderRadius: radii.tile,
    padding: spacing.sm
  },
  tag: { ...type.meta, color: colors.agentQuestionText },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  primaryButton: {
    minHeight: 36,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center'
  },
  primaryLabel: { ...type.rowTitle, fontWeight: '600', color: colors.onAccent },
  secondaryButton: {
    minHeight: 36,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center'
  },
  secondaryLabel: { ...type.rowTitle, color: colors.textPrimary },
  destructiveLabel: { ...type.rowTitle, color: colors.statusRed },
  input: {
    ...type.body,
    minHeight: 44,
    borderRadius: radii.control,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusRowColumn: { gap: spacing.sm, paddingTop: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: radii.pill },
  search: { marginBottom: spacing.md }
}))
