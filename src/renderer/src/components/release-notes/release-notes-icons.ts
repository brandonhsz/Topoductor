import {
  Bell,
  Bot,
  Folder,
  GitBranch,
  Globe,
  Keyboard,
  LayoutGrid,
  MessageSquare,
  Palette,
  PawPrint,
  RefreshCw,
  Rocket,
  Server,
  Settings,
  Shield,
  Smartphone,
  Sparkles,
  SquareTerminal,
  UserRound,
  Zap,
  type LucideIcon
} from 'lucide-react'

/** The icon names a release block may use (lucide kebab-case); a static map keeps the bundle small. */
const RELEASE_NOTES_ICONS: Readonly<Record<string, LucideIcon>> = {
  bell: Bell,
  bot: Bot,
  folder: Folder,
  'git-branch': GitBranch,
  globe: Globe,
  keyboard: Keyboard,
  'layout-grid': LayoutGrid,
  'message-square': MessageSquare,
  palette: Palette,
  'paw-print': PawPrint,
  'refresh-cw': RefreshCw,
  rocket: Rocket,
  server: Server,
  settings: Settings,
  shield: Shield,
  smartphone: Smartphone,
  sparkles: Sparkles,
  'square-terminal': SquareTerminal,
  'user-round': UserRound,
  zap: Zap
}

export function releaseNotesIcon(name: string): LucideIcon {
  return RELEASE_NOTES_ICONS[name] ?? Sparkles
}
