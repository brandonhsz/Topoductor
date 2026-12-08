// Login profiles can rebuild PATH; re-add Topo's CLI first and Topo's own agent copies last.
export const TOPO_CLI_POSIX_PATH_RESTORE = `if [ -n "\${TOPO_CLI_BIN_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$TOPO_CLI_BIN_DIR"|"$TOPO_CLI_BIN_DIR":*) ;;
    *) export PATH="$TOPO_CLI_BIN_DIR\${PATH:+:$PATH}" ;;
  esac
fi
if [ -n "\${TOPO_MANAGED_AGENT_PATH:-}" ]; then
  case ":\${PATH:-}:" in
    *":$TOPO_MANAGED_AGENT_PATH:"*) ;;
    *) export PATH="\${PATH:+$PATH:}$TOPO_MANAGED_AGENT_PATH" ;;
  esac
fi`
