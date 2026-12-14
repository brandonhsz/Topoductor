/** Tells the waiting desktop the person said no. */
export function CancelAuthorizeForm({ authorize }: { authorize: string }) {
  return (
    <form method="post" action="/web/authorize">
      <input type="hidden" name="authorize" value={authorize} />
      <input type="hidden" name="decision" value="deny" />
      <button type="submit" className="secondary">
        Cancelar
      </button>
    </form>
  )
}
