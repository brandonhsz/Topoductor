// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__topo_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__topo_cwd_reported-}" ]]; then
    __topo_cwd_reported=$PWD
    local LC_ALL=C __topo_e= __topo_c __topo_i
    for (( __topo_i = 0; __topo_i < \${#PWD}; __topo_i++ )); do
      __topo_c=\${PWD:__topo_i:1}
      case $__topo_c in
        [A-Za-z0-9/._~-]) __topo_e+=$__topo_c ;;
        *) builtin printf -v __topo_c '%d' "'$__topo_c"; builtin printf -v __topo_c '%%%02X' $(( __topo_c & 255 )); __topo_e+=$__topo_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__topo_e" != //* ]]; then
      __topo_e="/\${__topo_e:1:1}:/\${__topo_e:3}"
    fi
    __topo_cwd_encoded=$__topo_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__topo_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__topo_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__topo_cwd_reported-} ]]; then
    builtin typeset -g __topo_cwd_reported=$PWD
    local __topo_e= __topo_c __topo_i
    for (( __topo_i = 1; __topo_i <= $#PWD; __topo_i++ )); do
      __topo_c=$PWD[__topo_i]
      case $__topo_c in
        ([A-Za-z0-9/._~-]) __topo_e+=$__topo_c ;;
        (*) builtin printf -v __topo_c '%d' "'$__topo_c"; builtin printf -v __topo_c '%%%02X' $(( __topo_c & 255 )); __topo_e+=$__topo_c ;;
      esac
    done
    builtin typeset -g __topo_cwd_encoded=$__topo_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__topo_cwd_encoded-}"
}`
