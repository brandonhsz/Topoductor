/** What the sign-in pages say about the desktop asking, read from the authorize request they carry. */
export function authorizeIntro(authorize: string | undefined): string | null {
  if (!authorize) {
    return null
  }
  const params = new URLSearchParams(authorize)
  const machine = params.get('machine_label')?.trim()
  return machine
    ? `Topo en «${machine}» quiere conectarse a tu cuenta.`
    : 'Topo quiere conectarse a tu cuenta.'
}

/** Links between sign-in and sign-up keep the desktop's request and the page to return to. */
export function carriedQuery(params: { authorize?: string; next?: string }): string {
  const query = new URLSearchParams()
  if (params.authorize) {
    query.set('authorize', params.authorize)
  }
  if (params.next) {
    query.set('next', params.next)
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}
