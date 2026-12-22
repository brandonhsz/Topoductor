// Flags of the commands that run a step on another host: its tools, the code to send, the file to bring back.
export const PAIRED_HOST_WORK_FLAG_HELP: Record<string, Record<string, string>> = {
  'file pull': {
    path: '--path <path>          File to copy, relative to its workspace; also accepted positionally',
    out: '--out <path>           Where to save it here (default: its own name in this folder)',
    force: '--force                Replace an existing file here'
  },
  'host list': {
    tools: '--tools                Ask each host which build tools it has'
  },
  'host send-code': {
    to: '--to <server>          Paired server that receives the code',
    repo: '--repo <selector>      Project on that server (default: the one matching this)'
  }
}
