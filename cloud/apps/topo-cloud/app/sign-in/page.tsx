import { AuthCard } from '../_components/auth-card'
import { CancelAuthorizeForm } from '../_components/cancel-authorize-form'
import { authorizeIntro, carriedQuery } from '../../src/web/authorize-page-context'
import { errorMessage, firstParam, noticeMessage } from '../../src/web/page-copy'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams
  const authorize = firstParam(params.authorize)
  const next = firstParam(params.next)
  return (
    <AuthCard
      title="Inicia sesión"
      intro={authorizeIntro(authorize) ?? 'Entra con tu cuenta de Topo Cloud.'}
      error={errorMessage(firstParam(params.error))}
      notice={noticeMessage(firstParam(params.notice))}
    >
      <div className="actions">
        <form method="post" action="/web/sign-in">
          {authorize ? <input type="hidden" name="authorize" value={authorize} /> : null}
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <label>
            Correo
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              defaultValue={firstParam(params.email) ?? ''}
            />
          </label>
          <label>
            Contraseña
            <input type="password" name="password" autoComplete="current-password" required />
          </label>
          <button type="submit">Iniciar sesión</button>
        </form>
        {authorize ? <CancelAuthorizeForm authorize={authorize} /> : null}
      </div>
      <p className="switch">
        ¿No tienes cuenta? <a href={`/sign-up${carriedQuery({ authorize, next })}`}>Crea una</a>
      </p>
    </AuthCard>
  )
}
