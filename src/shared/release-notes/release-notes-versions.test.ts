import { describe, expect, it } from 'vitest'
import { decideReleaseNotesOnLaunch, selectReleaseNotesVersions } from './release-notes-versions'

describe('decideReleaseNotesOnLaunch', () => {
  it('only records the version on a fresh install', () => {
    expect(
      decideReleaseNotesOnLaunch({
        currentVersion: '1.4.309',
        lastSeenVersion: undefined,
        showOnUpdate: undefined
      })
    ).toEqual({ action: 'record' })
  })

  it('shows notes after an upgrade', () => {
    expect(
      decideReleaseNotesOnLaunch({
        currentVersion: '1.4.309',
        lastSeenVersion: '1.4.306',
        showOnUpdate: undefined
      })
    ).toEqual({ action: 'show', fromVersion: '1.4.306' })
  })

  it('records without showing when the user turned it off', () => {
    expect(
      decideReleaseNotesOnLaunch({
        currentVersion: '1.4.309',
        lastSeenVersion: '1.4.306',
        showOnUpdate: false
      })
    ).toEqual({ action: 'record' })
  })

  it('does nothing on the same version and records a downgrade', () => {
    expect(
      decideReleaseNotesOnLaunch({
        currentVersion: '1.4.309',
        lastSeenVersion: '1.4.309',
        showOnUpdate: true
      })
    ).toEqual({ action: 'none' })
    expect(
      decideReleaseNotesOnLaunch({
        currentVersion: '1.4.300',
        lastSeenVersion: '1.4.309',
        showOnUpdate: true
      })
    ).toEqual({ action: 'record' })
  })

  it('ignores unparseable running versions', () => {
    expect(
      decideReleaseNotesOnLaunch({
        currentVersion: 'web',
        lastSeenVersion: '1.4.1',
        showOnUpdate: true
      })
    ).toEqual({ action: 'none' })
  })
})

describe('selectReleaseNotesVersions', () => {
  const versions = [
    '1.4.305',
    '1.4.306',
    '1.4.307',
    '1.4.308',
    '1.4.309',
    '1.4.310',
    '1.4.308-rc.1'
  ]

  it('returns the skipped versions newest first, excluding the last seen one', () => {
    expect(selectReleaseNotesVersions(versions, '1.4.306', '1.4.309')).toEqual([
      '1.4.309',
      '1.4.308',
      '1.4.307'
    ])
  })

  it('keeps a prerelease only when it is the running version', () => {
    expect(selectReleaseNotesVersions(versions, '1.4.307', '1.4.308-rc.1')).toEqual([
      '1.4.308-rc.1'
    ])
  })

  it('returns the newest release up to the target without a lower bound', () => {
    expect(selectReleaseNotesVersions(versions, null, '1.4.309')).toEqual(['1.4.309'])
    expect(selectReleaseNotesVersions(['1.4.305'], null, '1.4.309')).toEqual(['1.4.305'])
  })
})
