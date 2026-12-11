'use client'

export type HostRepo = { id: string; name: string }

/** `null` means every repo; the session then carries no allowlist. */
export function VisibleReposPicker({
  hostLabel,
  repos,
  selected,
  onChange
}: {
  hostLabel: string
  repos: HostRepo[]
  selected: string[] | null
  onChange: (next: string[] | null) => void
}) {
  const checked = new Set(selected ?? repos.map((repo) => repo.id))
  const count = repos.filter((repo) => checked.has(repo.id)).length
  const all = count === repos.length
  const toggle = (id: string, on: boolean) => {
    const next = repos.map((repo) => repo.id).filter((repoId) => (repoId === id ? on : checked.has(repoId)))
    onChange(next.length === repos.length ? null : next)
  }

  return (
    <details className="repo-picker">
      <summary className="muted">
        Repos visibles ({all ? 'todos' : `${count} de ${repos.length}`})
      </summary>
      <div className="repo-picker-list" role="group" aria-label={`Repos visibles en ${hostLabel}`}>
        <label className="check">
          <input type="checkbox" checked={all} onChange={(event) => onChange(event.target.checked ? null : [])} />
          Todos
        </label>
        {repos.map((repo) => (
          <label key={repo.id} className="check" title={repo.id}>
            <input
              type="checkbox"
              checked={checked.has(repo.id)}
              onChange={(event) => toggle(repo.id, event.target.checked)}
            />
            {repo.name}
          </label>
        ))}
      </div>
    </details>
  )
}
