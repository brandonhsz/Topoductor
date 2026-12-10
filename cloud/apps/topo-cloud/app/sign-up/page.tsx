import { AuthCard } from '../_components/auth-card'
import { CancelAuthorizeForm } from '../_components/cancel-authorize-form'
import { authorizeIntro, carriedQuery } from '../../src/web/authorize-page-context'
import { errorMessage, firstParam } from '../../src/web/page-copy'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

export default async function SignUpPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams
  const authorize = firstParam(params.authorize)
  const next = firstParam(params.next)
  return (
    <AuthCard
      title="Crea tu cuenta"
      intro={authorizeIntro(authorize) ?? 'Una cuenta para iniciar sesión en Topo desde cualquier equipo.'}
      error={errorMessage(firstParam(params.error))}
    >
      <div className="actions">
        <form method="post" action="/web/sign-up">
          {authorize ? <input type="hidden" name="authorize" value={authorize} /> : null}
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <label>
            Nombre
            <input
              type="text"
              name="displayName"
              autoComplete="name"
              maxLength={100}
              defaultValue={firstParam(params.displayName) ?? ''}
            />
          </label>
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
            <input
              type="password"
              name="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={200}
              required
            />
          </label>
          <button type="submit">Crear cuenta</button>
        </form>
        {authorize ? <CancelAuthorizeForm authorize={authorize} /> : null}
      </div>
      <p className="switch">
        ¿Ya tienes cuenta? <a href={`/sign-in${carriedQuery({ authorize, next })}`}>Inicia sesión</a>
      </p>
    </AuthCard>
  )
}
