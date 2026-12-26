import { useLayoutEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, Globe } from 'lucide-react-native'
import { ActionSheetModal, type ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { openExternalLink } from '../../platform/external-links/external-link'
import { useClipboardWriter } from '../../platform/clipboard/clipboard'
import { triggerError } from '../../platform/haptics/haptics'
import type { OpenUrlInTopo } from '../tab-navigation/use-open-url-in-topo'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'

// Choices for a tapped web link: Topo's browser on the host, the phone's browser, or the clipboard.
export function MobileLinkActionSheet(props: {
  url: string
  // Called once the sheet has slid away; the URL stays on screen until then.
  onClose: () => void
  // Absent where a Topo browser tab cannot open (a host without streaming, or an older one in the Floating Workspace).
  openInTopo?: OpenUrlInTopo
}): React.JSX.Element {
  const { url, onClose, openInTopo } = props
  const t = useMobileTranslation()
  const clipboard = useClipboardWriter()
  const [visible, setVisible] = useState(true)
  // Back, drags and backdrop taps animate before onClose runs.
  const phase = useRef<'open' | 'dismissing' | 'closed'>('open')
  const [copied, setCopied] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const pending = useRef<Promise<boolean> | null>(null)
  const cancelWait = () => {
    pending.current = null
    setWaiting(false)
  }
  // Hidden chats retain state. Cancel the wait before a different link or visit takes over.
  useLayoutEffect(() => cancelWait, [url, openInTopo])
  const close = () => {
    phase.current = 'closed'
    cancelWait()
    setVisible(false)
  }
  const tryTopo = () => {
    if (phase.current !== 'open' || pending.current || !openInTopo) {
      return
    }
    openInTopo(url, (ready) => {
      pending.current = ready
      setWaiting(true)
      void ready.then((canRetry) => {
        if (pending.current === ready) {
          cancelWait()
          if (canRetry) {
            tryTopo()
          }
        }
      })
    })
    if (!pending.current) {
      close()
    }
  }
  const actions: ActionSheetAction[] = []
  if (openInTopo) {
    actions.push({
      id: 'openInTopo',
      label: t('session.linkActionSheet.openInTopo', 'Open in Topo browser'),
      icon: Globe,
      loading: waiting,
      skipAutoClose: true,
      onPress: tryTopo
    })
  }
  actions.push(
    {
      // The phone's default browser, whichever the person set.
      id: 'openInBrowser',
      label: t('session.linkActionSheet.openInBrowser', 'Open in system browser'),
      icon: ExternalLink,
      skipAutoClose: true,
      onPress: () => {
        if (phase.current === 'open') {
          close()
          void openExternalLink(url)
        }
      }
    },
    {
      id: 'copyLink',
      label: copied
        ? t('common.copied', 'Copied')
        : t('session.linkActionSheet.copyLink', 'Copy link'),
      icon: Copy,
      onPress: () => {
        void clipboard.writeText(url).then(
          () => setCopied(true),
          () => triggerError()
        )
      }
    }
  )
  return (
    <ActionSheetModal
      visible={visible}
      title={url}
      actions={actions}
      onClose={close}
      onDismissChange={(dismissing) => {
        if (phase.current !== 'closed') {
          phase.current = dismissing ? 'dismissing' : 'open'
          if (dismissing) {
            cancelWait()
          }
        }
      }}
      onAfterClose={onClose}
    />
  )
}
