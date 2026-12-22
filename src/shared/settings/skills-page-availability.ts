/** Fail-closed: only a profile the loader froze as existing keeps the Skills page. */
export function isSkillsPageAvailable(
  settings: { skillsPageAvailable?: boolean } | null | undefined
): boolean {
  return settings?.skillsPageAvailable === true
}
