import { redirect } from 'next/navigation'
import { AuthCard } from '../_components/auth-card'
import { listMemberships } from '../../src/accounts/organizations'
import { countActiveDesktopSessions } from '../../src/auth/desktop-sessions'
import { currentWebUser } from '../../src/web/current-web-user'
import { errorMessage, firstParam } from '../../src/web/page-copy'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

export default async function AccountPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await currentWebUser()
  if (!user) {
    redirect('/sign-in?next=/account')
  }
  const [organizations, devices] = await Promise.all([
    listMemberships(user.id),
    countActiveDesktopSessions(user.id)
  ])
  return (
    <AuthCard title="Tu cuenta" error={errorMessage(firstParam((await searchParams).error))}>
      <dl>
        <dt>Nombre</dt>
        <dd>{user.displayName ?? '—'}</dd>
        <dt>Correo</dt>
        <dd>{user.email}</dd>
        <dt>Organización</dt>
        <dd>{organizations.map((org) => org.name).join(', ')}</dd>
        <dt>Equipos</dt>
        <dd>{devices === 1 ? '1 sesión de Topo' : `${devices} sesiones de Topo`}</dd>
      </dl>
      <p>
        <a href="/sessions">Sesiones web</a> · <a href="/push-subscribe">Notificaciones push</a>
      </p>
      <div className="actions">
        <form method="post" action="/web/sign-out">
          <button type="submit" className="secondary">
            Cerrar sesión
          </button>
        </form>
        <form method="post" action="/web/sign-out-everywhere">
          <button type="submit" className="danger">
            Cerrar sesión en todos los dispositivos
          </button>
        </form>
      </div>
    </AuthCard>
  )
}
