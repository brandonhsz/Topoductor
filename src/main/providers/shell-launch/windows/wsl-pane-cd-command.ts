import { toLinuxPath } from '../../../../shared/file-access/wsl-paths'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'

const DRIVE_PATH = /^([A-Za-z]):[/\\]/

// Last resort for every pane: a missing mount or folder must not close the terminal.
const HOME_FALLBACK = 'cd "$HOME" 2>/dev/null || cd /'

/**
 * Shell function: whether the folder just entered is on Windows drive `letter`. A distro can have a
 * folder of its own there or mount one over it. The kernel names the folder's mount through an open
 * file; where it doesn't (WSL 1), the folder counts as the drive's. Behind a symlink any drive will do.
 * A share mounted at the drive's own folder (`$1`), or behind a link there, counts too: WSL never
 * mounts network drives itself. The kernel writes a space in a mount's folder as \040.
 */
function onDriveFunction(letter: string): string {
  return `topo_unescape() {
  topo_todo=$1 topo_text=
  while :; do
    case "$topo_todo" in *\\\\[0-7][0-7][0-7]*) ;; *) break ;; esac
    topo_text=$topo_text\${topo_todo%%\\\\*} topo_todo=\${topo_todo#*\\\\}
    topo_char=$(printf "\\\\\${topo_todo%"\${topo_todo#???}"}x")
    topo_text=$topo_text\${topo_char%x} topo_todo=\${topo_todo#???}
  done
  topo_text=$topo_text$topo_todo
}
topo_on_drive() {
  topo_mount=$(while read -r topo_key topo_value; do
    [ "$topo_key" != mnt_id: ] || echo "$topo_value"
  done 2>/dev/null 9<. </proc/self/fdinfo/9)
  while read -r topo_id topo_parent topo_device topo_root topo_point topo_rest; do
    [ "$topo_id" = "$topo_mount" ] || continue
    topo_rest=\${topo_rest#* - }
    case "$topo_rest" in "cifs "*|"smb3 "*)
      topo_unescape "$topo_point"
      topo_point=$topo_text
      topo_real=$(cd "$1" && pwd -P)
      [ "$topo_real" = "$1" ] || case "$topo_real/" in "$topo_point"/*) return 0 ;; esac
      [ "$topo_point" = "$1" ]; return ;;
    esac
    case "$topo_rest" in "drvfs "*|"virtiofs "*|"9p "*aname=drvfs*) ;; *) return 1 ;; esac
    [ "$(pwd -P)" = "$PWD" ] || return 0
    [ "$topo_root" = / ] || return 1
    case "\${topo_rest#* }" in [${letter}${letter.toUpperCase()}]:*) ;; [A-Za-z]:*) return 1 ;; esac
    return 0
  done 2>/dev/null </proc/self/mountinfo
  return 0
}`
}

/**
 * `cd` that opens a WSL pane. A drive cwd asks the distro for its mount (`[automount] root` may not
 * be /mnt/), then tries the default /mnt/<letter> spelling, then $HOME. Other cwds are literal.
 */
export function buildWslPaneCdCommand(cwd: string | null): string {
  if (cwd === null) {
    // No drive cwd: keep the old /mnt/c start without asking the distro for a mount.
    return `{ cd /mnt/c 2>/dev/null || ${HOME_FALLBACK}; }`
  }
  const drive = DRIVE_PATH.exec(cwd)
  if (!drive) {
    return `cd ${quotePosixShell(cwd)}`
  }
  const letter = drive[1].toLowerCase()
  const upper = letter.toUpperCase()
  const defaultPath = toLinuxPath(cwd)
  const tail = defaultPath.slice(`/mnt/${letter}`.length) || '/'
  return `{ ${onDriveFunction(letter)}
topo_other=
topo_open() { cd "$1$2" 2>/dev/null || return 1; topo_on_drive "$1" || { topo_other=$PWD; return 1; }; }
{ topo_drive=$(wslpath -u '${upper}:\\' 2>/dev/null) && case "$topo_drive" in /*) ;; *) false ;; esac && topo_open "\${topo_drive%/}" ${quotePosixShell(tail)}; } ||
topo_open /mnt/${letter} ${quotePosixShell(tail)} || {
  if [ -n "$topo_other" ]; then
    printf '%s\\n' "Topo did not open $topo_other: in this WSL distro it is not the folder on your Windows drive ${upper}:. Starting in your home folder." >&2
  else
    echo "Topo could not open the project folder in this WSL distro; starting in your home folder." >&2
  fi
  ${HOME_FALLBACK}
}; }`
}
