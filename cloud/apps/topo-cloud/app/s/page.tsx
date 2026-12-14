import { SharedSessionOpener } from './shared-session-opener'

export const metadata = { title: 'Topo · Sesión compartida', robots: { index: false } }

export default function SharedSessionPage() {
  return (
    <main className="card">
      <div className="brand">Topo Cloud</div>
      <h1>Abriendo Topo</h1>
      <SharedSessionOpener />
    </main>
  )
}
