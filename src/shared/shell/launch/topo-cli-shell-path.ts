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

// Fish equivalent of TOPO_CLI_POSIX_PATH_RESTORE; never uses bare fish_add_path (which mutates universal $fish_user_paths).
export const TOPO_CLI_FISH_PATH_RESTORE = `if set -q TOPO_CLI_BIN_DIR; and test -n "$TOPO_CLI_BIN_DIR"
  if not set -q PATH[1]; or test "x$PATH[1]" != "x$TOPO_CLI_BIN_DIR"
    set -l _topo_path_rest
    for _topo_path_entry in $PATH
      if test "x$_topo_path_entry" != "x$TOPO_CLI_BIN_DIR"
        set -a _topo_path_rest "$_topo_path_entry"
      end
    end
    set -gx PATH "$TOPO_CLI_BIN_DIR" $_topo_path_rest
  end
end
if set -q TOPO_MANAGED_AGENT_PATH
  for _topo_agent_dir in $TOPO_MANAGED_AGENT_PATH
    if test -n "$_topo_agent_dir"; and not contains -- "$_topo_agent_dir" $PATH
      set -gx PATH $PATH "$_topo_agent_dir"
    end
  end
end`
