import { POSIX_WSL_SHELL_EXIT_FUNCTION } from '../../../shared/shell/wsl/wsl-shell-exit-marker'
/**
 * A WSL bridge sh/dash/ash pane's ENV file (read once, by interactive shells only, after the login
 * profile). It first hands ENV back to the user's own value, so children see theirs, and sources it.
 * Then, inside WSL, it prefixes PS1 with the folder report; dash has no prompt hook, so the report
 * runs in a command substitution and re-encodes $PWD byte by byte every prompt. bash and busybox
 * ash (fancy prompt, on in Alpine's and Debian's builds) get it inside \\[ \\] so the invisible bytes
 * do not count toward the prompt's width; dash has no line editor to miscount, and would print \\[.
 */
export const SH_WSL_ENV_FILE = `# Topo WSL bridge sh ENV: restore the user's ENV, then report the folder (OSC 7) at each prompt.
if [ -n "\${TOPO_WSL_USER_ENV:-}" ]; then
  ENV=$TOPO_WSL_USER_ENV
  unset TOPO_WSL_USER_ENV
  # The shell expands ENV's value before reading it; a here-document does the same without
  # parsing the user's quotes as shell syntax.
  eval "IFS= read -r __topo_user_env <<__TOPO_USER_ENV_EOF
$ENV
__TOPO_USER_ENV_EOF
"
  if [ -r "$__topo_user_env" ]; then
    . "$__topo_user_env"
  fi
  unset __topo_user_env
else
  unset ENV TOPO_WSL_USER_ENV
fi
if [ -n "\${WSL_DISTRO_NAME:-}" ]; then
  __topo_wsl_cwd_report() {
    LC_ALL=C
    __topo_p=$PWD
    __topo_e=
    while [ -n "$__topo_p" ]; do
      __topo_r=\${__topo_p#?}
      __topo_c=\${__topo_p%"$__topo_r"}
      __topo_p=$__topo_r
      case $__topo_c in
        [A-Za-z0-9/._~-]) __topo_e=$__topo_e$__topo_c ;;
        *) __topo_e=$__topo_e$(printf '%%%02X' $(( $(printf '%d' "'$__topo_c") & 255 ))) ;;
      esac
    done
    printf '\\033]7;file://%s\\007' "$__topo_e"
  }
  case $PS1 in
    *__topo_wsl_cwd_report*) ;;
    *)
      if [ -n "\${BASH_VERSION:-}" ] || [ -n "\${BB_ASH_VERSION:-}" ]; then
        PS1='\\[$(__topo_wsl_cwd_report)\\]'"$PS1"
      else
        PS1='$(__topo_wsl_cwd_report)'"$PS1"
      fi
      ;;
  esac
  # \`exit\` reports its status (see the bash rcfile). Only bash has $BASHPID to skip a subshell's
  # exit; as sh it is in POSIX mode, where \`exit\` can't be a function, so an alias calls it.
  if [ -n "\${BASH_VERSION:-}" ] && ! alias exit >/dev/null 2>&1; then
${POSIX_WSL_SHELL_EXIT_FUNCTION.replace(/^/gm, '  ')}
    alias exit=__topo_wsl_exit
  fi
fi
`
