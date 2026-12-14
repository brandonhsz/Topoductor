// Spanish copy for the error and notice codes the form routes redirect with.
const ERROR_MESSAGES: Record<string, string> = {
  invalid_credentials: 'El correo o la contraseña no son correctos.',
  throttled: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
  email_taken: 'Ya existe una cuenta con ese correo. Inicia sesión.',
  invalid_email: 'Escribe un correo válido.',
  weak_password: 'La contraseña debe tener al menos 8 caracteres.',
  unknown_client: 'Esta aplicación no puede iniciar sesión en Topo Cloud.',
  invalid_redirect_uri: 'El enlace de inicio de sesión no es válido. Vuelve a Topo e inténtalo de nuevo.'
}

const NOTICE_MESSAGES: Record<string, string> = {
  signed_out_everywhere: 'Cerraste sesión en todos tus dispositivos.'
}

export function errorMessage(code: string | undefined): string | null {
  return code ? (ERROR_MESSAGES[code] ?? 'Algo salió mal. Inténtalo de nuevo.') : null
}

export function noticeMessage(code: string | undefined): string | null {
  return code ? (NOTICE_MESSAGES[code] ?? null) : null
}

/** Next hands repeated query keys over as arrays; the pages only read the first. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}
