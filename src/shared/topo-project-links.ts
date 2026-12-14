// Topo's public pages: the repository, its releases and issues, and the docs under docs/site.
export const TOPO_REPO_URL = 'https://github.com/brandonhsz/Topoductor'
export const TOPO_RELEASES_URL = `${TOPO_REPO_URL}/releases`

const TOPO_DOCS_ROOT = `${TOPO_REPO_URL}/blob/main/docs/site/content/docs`

/** A docs page by its site path, e.g. `model/worktrees` or `terminal#windows-administrator-mode`. */
export function topoDocsUrl(page = 'index'): string {
  const [path, anchor] = page.split('#')
  return `${TOPO_DOCS_ROOT}/${path}.mdx${anchor ? `#${anchor}` : ''}`
}
