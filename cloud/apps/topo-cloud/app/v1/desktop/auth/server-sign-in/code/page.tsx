import { AuthCard } from '../../../../../_components/auth-card'
import { firstParam } from '../../../../../../src/web/page-copy'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

/** Where a terminal or phone sign-in lands: the code to paste back into Topo on the host. */
export default async function ServerSignInCodePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams
  const code = firstParam(params.code)
  const state = firstParam(params.state)
  if (!code || firstParam(params.error)) {
    return (
      <AuthCard title="Inicio de sesión cancelado">
        <p>Vuelve a Topo e inicia sesión de nuevo.</p>
      </AuthCard>
    )
  }
  return (
    <AuthCard
      title="Copia este código"
      intro="Pégalo en Topo en el equipo donde iniciaste sesión. Caduca en 5 minutos y solo sirve una vez."
    >
      <div className="code">{code}</div>
      {state ? (
        <>
          <p className="muted">Si Topo también te pide el estado, es este:</p>
          <div className="code">{state}</div>
        </>
      ) : null}
    </AuthCard>
  )
}
