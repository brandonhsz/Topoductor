import type { ReactNode } from 'react'

export function AuthCard({
  title,
  intro,
  error,
  notice,
  children
}: {
  title: string
  intro?: ReactNode
  error?: string | null
  notice?: string | null
  children: ReactNode
}) {
  return (
    <main className="card">
      <div className="brand">Topo Cloud</div>
      <h1>{title}</h1>
      {intro ? <p className="muted">{intro}</p> : null}
      {error ? (
        <div className="alert error" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? <div className="alert notice">{notice}</div> : null}
      {children}
    </main>
  )
}
