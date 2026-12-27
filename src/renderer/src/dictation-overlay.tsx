import './assets/renderer.css'
import './components/dictation/system-wide/dictation-overlay.css'
import { createRoot } from 'react-dom/client'
import { DictationOverlayRoot } from './components/dictation/system-wide/DictationOverlayRoot'

const root = document.getElementById('root')
if (!root) {
  throw new Error('Dictation overlay root element not found.')
}
createRoot(root).render(<DictationOverlayRoot />)
