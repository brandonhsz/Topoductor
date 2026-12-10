import { redirect } from 'next/navigation'
import { currentWebUser } from '../../src/web/current-web-user'
import { WebSessionsPanel } from './web-sessions-panel'

export const dynamic = 'force-dynamic'

export default async function WebSessionsPage() {
  const user = await currentWebUser()
  if (!user) {
    redirect('/sign-in?next=/sessions')
  }
  return (
    <main className="card wide">
      <div className="brand">Topo Cloud</div>
      <h1>Sesiones web</h1>
      <p className="muted">
        Enciende una sesión temporal en uno de tus hosts y trabaja en Topo desde este navegador.
        Todo corre en el host; al apagarla se cierra el túnel y se revoca el acceso.
      </p>
      <WebSessionsPanel />
      <p className="switch">
        <a href="/account">Volver a tu cuenta</a>
      </p>
    </main>
  )
}
