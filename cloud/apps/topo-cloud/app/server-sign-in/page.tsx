import { redirect } from 'next/navigation'
import { AuthCard } from '../_components/auth-card'
import { currentWebUser } from '../../src/web/current-web-user'
import { firstParam } from '../../src/web/page-copy'
import {
  findServerSignInRequest,
  normalizeUserCode
} from '../../src/server-sign-in/server-sign-in-requests'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

const PLATFORM_NAMES: Record<string, string> = {
  macos: 'macOS',
  linux: 'Linux',
  windows: 'Windows',
  ios: 'iPhone',
  android: 'Android'
}

const RESULTS: Record<string, { title: string; text: string }> = {
  approved: {
    title: 'Equipo aprobado',
    text: 'Vuelve a la terminal: el equipo terminará de iniciar sesión en unos segundos.'
  },
  denied: { title: 'Solicitud rechazada', text: 'El equipo no inició sesión con tu cuenta.' },
  not_found: {
    title: 'Solicitud no disponible',
    text: 'Esta solicitud ya expiró o ya fue respondida. Inicia sesión de nuevo desde el equipo.'
  }
}

export default async function ServerSignInPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams
  const userCode = normalizeUserCode(firstParam(params.user_code) ?? '')
  const user = await currentWebUser()
  if (!user) {
    const next = userCode ? `/server-sign-in?user_code=${userCode}` : '/server-sign-in'
    redirect(`/sign-in?${new URLSearchParams({ next })}`)
  }
  const result = RESULTS[firstParam(params.result) ?? '']
  if (result) {
    return (
      <AuthCard title={result.title}>
        <p>{result.text}</p>
      </AuthCard>
    )
  }
  if (!userCode) {
    return (
      <AuthCard title="Aprobar un equipo" intro="Escribe el código que muestra la terminal.">
        <form method="get" action="/server-sign-in">
          <label>
            Código
            <input name="user_code" placeholder="ABCD-EFGH" autoComplete="off" required />
          </label>
          <button type="submit">Continuar</button>
        </form>
      </AuthCard>
    )
  }
  const pending = await findServerSignInRequest(userCode)
  if (!pending || pending.status !== 'pending') {
    const notFound = RESULTS.not_found
    return (
      <AuthCard title={notFound?.title ?? ''}>
        <p>{notFound?.text}</p>
      </AuthCard>
    )
  }
  return (
    <AuthCard
      title="¿Aprobar este equipo?"
      intro="Comprueba que el código coincide con el de la terminal antes de aprobar."
    >
      <div className="code user-code">{pending.userCode}</div>
      <dl>
        <dt>Equipo</dt>
        <dd>{pending.machineLabel}</dd>
        <dt>Sistema</dt>
        <dd>{PLATFORM_NAMES[pending.machinePlatform] ?? pending.machinePlatform}</dd>
        <dt>Cuenta</dt>
        <dd>{user.email}</dd>
      </dl>
      {pending.move?.previousEmail ? (
        <div className="alert error">
          Este equipo tenía la sesión de {pending.move.previousEmail}. Al aprobar pasará a tu cuenta
          {pending.move.linkedBotNames?.length
            ? ` y sus Topos (${pending.move.linkedBotNames.join(', ')}) dejarán de responder a la cuenta anterior`
            : ''}
          .
        </div>
      ) : null}
      <div className="actions">
        <form method="post" action="/web/server-sign-in">
          <input type="hidden" name="user_code" value={pending.userCode} />
          <input type="hidden" name="decision" value="approve" />
          <button type="submit">Aprobar</button>
        </form>
        <form method="post" action="/web/server-sign-in">
          <input type="hidden" name="user_code" value={pending.userCode} />
          <input type="hidden" name="decision" value="deny" />
          <button type="submit" className="secondary">
            Rechazar
          </button>
        </form>
      </div>
    </AuthCard>
  )
}
