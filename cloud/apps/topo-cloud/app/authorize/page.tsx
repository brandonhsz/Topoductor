import { redirect } from 'next/navigation'
import { AuthCard } from '../_components/auth-card'
import { CancelAuthorizeForm } from '../_components/cancel-authorize-form'
import { authorizeIntro } from '../../src/web/authorize-page-context'
import { currentWebUser } from '../../src/web/current-web-user'
import { firstParam } from '../../src/web/page-copy'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

export default async function AuthorizePage({ searchParams }: { searchParams: SearchParams }) {
  const authorize = firstParam((await searchParams).authorize)
  if (!authorize) {
    redirect('/account')
  }
  const user = await currentWebUser()
  if (!user) {
    redirect(`/sign-in?${new URLSearchParams({ authorize })}`)
  }
  return (
    <AuthCard title="Conectar Topo" intro={authorizeIntro(authorize)}>
      <p>
        Continuarás como <strong>{user.displayName ?? user.email}</strong>
        {user.displayName ? <span className="muted"> ({user.email})</span> : null}.
      </p>
      <div className="actions">
        <form method="post" action="/web/authorize">
          <input type="hidden" name="authorize" value={authorize} />
          <input type="hidden" name="decision" value="approve" />
          <button type="submit">Continuar</button>
        </form>
        <CancelAuthorizeForm authorize={authorize} />
      </div>
      <p className="switch">
        ¿No eres tú?{' '}
        <a href={`/sign-in?${new URLSearchParams({ authorize })}`}>Usa otra cuenta</a>
      </p>
    </AuthCard>
  )
}
