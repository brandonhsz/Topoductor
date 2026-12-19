// Clone from GitHub: the paired computer's repos as rows under the URL; a tap fills the URL.
import { useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Lock, Search } from 'lucide-react-native'
import { TextField } from '../components/composer-input/TextField'
import { groupFieldStylesSheet } from '../components/composer-input/composer-input-styles'
import { ListGroup, ListRow, SectionHeader } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { SettingsNote } from '../settings/settings-screen-frame'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { useGitHubRepoSuggestions } from './use-github-repo-suggestions'

// A sheet holds a handful of rows; searching narrows the rest.
const VISIBLE_ROWS = 8

export function GitHubRepoSuggestions(props: {
  client: RpcClient
  hostLabel: string
  selectedUrl: string
  onPick: (cloneUrl: string) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const fieldStyles = useThemedStyles(groupFieldStylesSheet)
  const [filter, setFilter] = useState('')
  const { status, repositories, searching } = useGitHubRepoSuggestions(props.client, filter)
  const spinner = <ActivityIndicator size="small" color={colors.textSecondary} />

  return (
    <View style={styles.section}>
      <SectionHeader
        title={t('projectAdmission.fromGitHub', 'From GitHub')}
        trailing={searching ? spinner : undefined}
      />
      {status === 'unavailable' ? (
        <SettingsNote>
          {t(
            'projectAdmission.gitHubSignedOut',
            'Sign in to GitHub on {{host}} to see your repositories here.',
            { host: props.hostLabel }
          )}
        </SettingsNote>
      ) : (
        <ListGroup>
          <TextField
            key="search"
            value={filter}
            onChangeText={setFilter}
            leading={<Search size={16} color={colors.textSecondary} />}
            placeholder={t('projectAdmission.searchGitHub', 'Search repositories')}
            accessibilityLabel={t('projectAdmission.searchGitHub', 'Search repositories')}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            maxLength={200}
            style={fieldStyles.line}
          />
          {status === 'loading' ? (
            <ListRow
              key="loading"
              title={t('projectAdmission.loadingRepositories', 'Loading repositories…')}
              accessory={spinner}
              disabled
            />
          ) : repositories.length === 0 && !searching ? (
            <ListRow
              key="empty"
              title={t('projectAdmission.noRepositories', 'No repositories found')}
              disabled
            />
          ) : (
            repositories
              .slice(0, VISIBLE_ROWS)
              .map((repo) => (
                <ListRow
                  key={repo.fullName}
                  title={repo.fullName}
                  subtitle={repo.description ?? undefined}
                  subtitleLines={1}
                  valueIcon={
                    repo.isPrivate ? <Lock size={14} color={colors.textSecondary} /> : undefined
                  }
                  checked={repo.cloneUrl === props.selectedUrl}
                  onPress={() => props.onPick(repo.cloneUrl)}
                />
              ))
          )}
        </ListGroup>
      )}
    </View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  section: { marginTop: spacing.lg }
}))
