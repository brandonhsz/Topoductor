// Workers clear the launching terminal's Topo identity too, for runs that skip run-vitest.mjs.
import './remove-live-topo-env.mjs'

// macOS /etc/zshrc and /etc/bashrc source /etc/{zsh,bash}rc_$TERM_PROGRAM.
for (const name of ['TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'TERM_SESSION_ID']) {
  delete process.env[name]
}
