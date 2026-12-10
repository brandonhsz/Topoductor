import { AuthCard } from '../../_components/auth-card'
import { firstParam } from '../../../src/web/page-copy'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

const ERRORS: Record<string, string> = {
  cancelled: 'Cancelaste el inicio de sesión en GitHub. Vuelve a Topo e inténtalo de nuevo.',
  expired: 'Este inicio de sesión caducó o ya se usó. Vuelve a Topo y conecta GitHub otra vez.',
  unavailable: 'GitHub no respondió. Vuelve a Topo e inténtalo de nuevo.'
}

/** Where a GitHub connect trip ends when its Topo had no loopback port: "Abrir Topo" hands it the result. */
export default async function GitHubConnectedPage({
  searchParams
}: {
  searchParams: SearchParams
}) {
  const params = await searchParams
  const token = firstParam(params.t)
  const error = firstParam(params.error)
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const link = `topo://github/link?t=${token}`
    return (
      <AuthCard
        title="GitHub conectado"
        intro="Vuelve a Topo para terminar. El enlace caduca en 10 minutos."
      >
        <div className="actions">
          <a href={link}>
            <button type="button">Abrir Topo</button>
          </a>
        </div>
      </AuthCard>
    )
  }
  if (firstParam(params.installed)) {
    return (
      <AuthCard title="App de Topo instalada">
        <p>Vuelve a Topo y pulsa Actualizar en GitHub para ver los repositorios nuevos.</p>
      </AuthCard>
    )
  }
  return (
    <AuthCard title="No se conectó GitHub" error={ERRORS[error ?? ''] ?? ERRORS.expired}>
      <p className="muted">Puedes cerrar esta pestaña.</p>
    </AuthCard>
  )
}
