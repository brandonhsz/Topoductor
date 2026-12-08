// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeArtifactSignInNotice } from './ClaudeArtifactSignInNotice'

describe('ClaudeArtifactSignInNotice', () => {
  afterEach(cleanup)

  it('names the kind it cannot show and signs in where the reader is', () => {
    const onSignIn = vi.fn()
    render(<ClaudeArtifactSignInNotice kind="design" onSignIn={onSignIn} />)
    expect(screen.getByText('Sign in to claude.ai to view this design')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to claude.ai' }))
    expect(onSignIn).toHaveBeenCalledOnce()
  })
})
