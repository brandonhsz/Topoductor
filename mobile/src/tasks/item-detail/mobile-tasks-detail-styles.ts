import { themedStyleSheet } from '../../theme/themed-styles'
import { spacing, type, radii } from '../../theme/mobile-theme'
import {
  composerInputStylesSheet,
  COMPOSER_TEXT_SIZE
} from '../../components/composer-input/composer-input-styles'

export const mobileTasksDetailStylesSheet = themedStyleSheet((colors, scheme) => ({
  // One line on what the sheet is for, under its header.
  sheetNote: {
    ...type.footnote,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.lg
  },
  // Between a sheet's action group and the group under it.
  groupGap: { height: spacing.lg },
  detailLoading: {
    paddingVertical: spacing.lg,
    alignItems: 'center'
  },
  detailLoadingInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm
  },
  detailError: {
    color: colors.statusRed,
    fontSize: 15
  },
  detailMetaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm
  },
  detailMetaItem: {
    minWidth: 96,
    flexGrow: 1
  },
  detailMetaLabel: {
    fontSize: 11,
    color: colors.textMuted,
    marginBottom: 2
  },
  detailMetaValue: {
    fontSize: 13,
    color: colors.textPrimary,
    fontWeight: '600'
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs
  },
  detailChip: {
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.translucentFill,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2
  },
  detailChipSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.translucentFill
  },
  detailChipText: {
    fontSize: 11,
    color: colors.textSecondary
  },
  issueTypeChipContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs
  },
  issueTypeDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill
  },
  detailSection: {
    gap: spacing.xs
  },
  detailSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm
  },
  detailSectionTitle: { ...type.sectionHeaderProminent, color: colors.textSecondary },
  detailSectionMeta: {
    flexShrink: 0,
    fontSize: 11,
    color: colors.textMuted
  },
  // Pickers sit beside text fields in these forms, so they wear the same field shell.
  fieldButton: {
    ...composerInputStylesSheet.resolve(scheme).field,
    paddingVertical: spacing.sm
  },
  fieldButtonDisabled: {
    opacity: 0.55
  },
  fieldButtonPlaceholder: {
    color: colors.textMuted
  },
  fieldButtonText: {
    flex: 1,
    fontSize: COMPOSER_TEXT_SIZE,
    color: colors.textPrimary
  }
}))
