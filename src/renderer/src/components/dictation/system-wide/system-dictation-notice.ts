/** Said on the floating pill: the user is in another app and would miss a toast in Topo. */
export function showSystemDictationNotice(text: string): void {
  void window.api.systemDictation
    .notice({ text, dark: document.documentElement.classList.contains('dark') })
    .catch((error: unknown) => console.warn('[system-dictation] notice failed', error))
}
