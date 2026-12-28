import {
  MAX_GITFILE_BYTES,
  parseGitdirMarkerPayload
} from '#shared/git/metadata/gitdir-marker-payload'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type {
  CheckoutMarkerState,
  RemoveLocalWorktreeMarkerOptions
} from './local-worktree-filesystem'

const WSL_MARKER_LINE_BYTES = 8192

function readMarkerLine(file: string): string {
  // Numeric bytes keep NUL visible across shells. Git strips trailing CRs before using the path.
  const bytes = `LC_ALL=C od -An -v -tu1 -N ${MAX_GITFILE_BYTES} -- ${file}`
  const firstLine = [
    '$1 == "ok" { ok=1; next }',
    '{ for (i=1; i<=NF; i++) {',
    'if ($i==10) { ok=1; exit }',
    'if ($i==0 || (++n>limit && $i!=13)) { bad=ok=1; exit }',
    'if (n<=limit) line=line sprintf("%c",$i)',
    '} }',
    'END { if (!ok) exit 4; if (!bad) printf "%s",line }'
  ].join(' ')
  return `topo_line=$({ ${bytes} && echo ok; } | LC_ALL=C awk -v limit=${WSL_MARKER_LINE_BYTES} '${firstLine}')`
}

export function wslCheckoutMetadataRead(target: string): string {
  const stat = `LC_ALL=C stat -Lc '%F#%d:%i#%z#%s' -- ${target}`
  // Only the first lookup can prove a missing backlink.
  return [
    `topo_meta=$(${stat}) || exit $?`,
    "case \"$topo_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac",
    `[ "\${topo_meta##*#}" -le ${MAX_GITFILE_BYTES} ]`,
    `LC_ALL=C head -c ${MAX_GITFILE_BYTES} -- ${target}`,
    `[ "$topo_meta" = "$(${stat})" ] || exit 4`
  ].join(' && ')
}

const PARSE_TOPO_GITDIR_LINE = [
  readMarkerLine('./.git'),
  // Shell patterns stall on long runs of padding.
  'case "$topo_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) topo_gitdir=$(printf \'%s\\n\' "${topo_line#*:}" | LC_ALL=C sed \'s/^[[:space:]]*//;s/\\([^[:space:]]\\)[[:space:]]*$/\\1/\') ;; *) topo_gitdir="" ;; esac'
].join(' && ')

const CHECK_MARKER_UNCHANGED =
  '[ "$(LC_ALL=C stat -c "%F#%d:%i#%z#%s" -- ./.git)" = "$topo_seen" ] || exit 4;'

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'topo_t=$1; topo_rm=$2; topo_mid=$3; topo_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$topo_t" 2>/dev/null)" = "$topo_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$topo_rm" ] || exit 4;',
    "if topo_m=$(LC_ALL=C stat -c '%F#%d:%i#%z#%s' -- ./.git 2>&1); then",
    "case \"$topo_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    `[ "\${topo_m##*#}" -le ${MAX_GITFILE_BYTES} ] || exit 4;`,
    'topo_seen=$topo_m; topo_m=${topo_m%#*#*};',
    '[ "${topo_m#*#}" = "$topo_mid" ] || exit 4;',
    `${PARSE_TOPO_GITDIR_LINE} || exit 4;`,
    '[ "$topo_gitdir" = "$topo_sgd" ] || exit 4;',
    CHECK_MARKER_UNCHANGED,
    'LC_ALL=C exec rm -rf -- "$@";',
    "else case \"$topo_m\" in *': No such file or directory'|*': Not a directory') exit 0 ;; *) printf '%s\\n' \"$topo_m\" >&2; exit 1 ;; esac; fi"
  ].join(' ')
)

const VERIFY_MARKERLESS_BATCH_AND_RM = quotePosixShell(
  [
    'topo_t=$1; topo_rm=$2; shift 2;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$topo_t" 2>/dev/null)" = "$topo_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$topo_rm" ] || exit 4;',
    "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;",
    'LC_ALL=C exec rm -rf -- "$@"'
  ].join(' ')
)

// Pin the sweep to a subshell cwd verified against topo_root_meta, re-verify before each rm batch, and exit the subshell before rmdir (#16463).
export function buildWslMarkerLastScript(
  target: string,
  {
    expectedMarker,
    forbidAnyMarker = false,
    expectedRoot,
    requireMarker = false
  }: RemoveLocalWorktreeMarkerOptions
): string {
  const expectedClause = forbidAnyMarker
    ? ' || true'
    : expectedMarker !== undefined
      ? ` || [ "$topo_gitdir#$topo_marker_ino" != ${quotePosixShell(expectedMarker)} ]`
      : ''
  const expectedRootClause =
    expectedRoot !== undefined
      ? `if [ "\${topo_root_meta#*#}" != ${quotePosixShell(expectedRoot)} ]; then exit 4; fi;`
      : ''
  const markerlessBranch = requireMarker
    ? "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;"
    : [
        "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi &&",
        `topo_find_status=0; LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKERLESS_BATCH_AND_RM} sh "$topo_target" "$topo_root_meta" {} + || topo_find_status=$?;`,
        'topo_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$topo_target") || exit $? &&',
        'case "$topo_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
        'if [ "$topo_cur_root" != "$topo_root_meta" ]; then exit 4; fi &&',
        "if topo_after=$(LC_ALL=C stat -c '%F' -- ./.git 2>&1); then exit 4;",
        'else case "$topo_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$topo_find_status" -ne 0 ]; then exit "$topo_find_status"; fi ;; *) printf \'%s\\n\' "$topo_after" >&2; exit 1 ;; esac; fi;'
      ].join(' ')
  return [
    `topo_target=${target};`,
    'topo_root_meta=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$topo_target") || exit $?;',
    'case "$topo_root_meta" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    expectedRootClause,
    '( cd -P -- "$topo_target" || exit $?;',
    "topo_pwd_meta=$(LC_ALL=C stat -c '%F#%d:%i' -- .) || exit $?;",
    'if [ "$topo_pwd_meta" != "$topo_root_meta" ]; then exit 4; fi;',
    "if topo_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i#%z#%s' -- ./.git 2>&1); then topo_has_git=1;",
    "else case \"$topo_meta\" in *': No such file or directory'|*': Not a directory') topo_has_git=0 ;; *) printf '%s\\n' \"$topo_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$topo_has_git" = 1 ]; then',
    "case \"$topo_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    `[ "\${topo_meta##*#}" -le ${MAX_GITFILE_BYTES} ] || exit 4;`,
    'topo_meta=${topo_meta%#*#*};',
    'topo_rest=${topo_meta#*#} && topo_marker_id=${topo_rest%#*} && topo_marker_ino=${topo_rest#*#} &&',
    `${PARSE_TOPO_GITDIR_LINE} || exit 4;`,
    `if [ -z "$topo_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'topo_saved_gitdir=$topo_gitdir &&',
    `topo_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$topo_target" "$topo_root_meta" "$topo_marker_id" "$topo_saved_gitdir" {} + || topo_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$topo_target" "$topo_root_meta" "$topo_marker_id" "$topo_saved_gitdir" {} + || topo_find_status=$?; fi;`,
    'topo_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$topo_target") || exit $? &&',
    'case "$topo_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$topo_cur_root" != "$topo_root_meta" ]; then exit 4; fi &&',
    "if topo_after=$(LC_ALL=C stat -c '%F#%d:%i#%z#%s' -- ./.git 2>&1); then",
    "case \"$topo_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    `[ "\${topo_after##*#}" -le ${MAX_GITFILE_BYTES} ] || exit 4;`,
    'topo_seen=$topo_after; topo_after=${topo_after%#*#*};',
    'if [ "${topo_after#*#}" != "$topo_marker_id" ]; then exit 4; fi &&',
    `${PARSE_TOPO_GITDIR_LINE} || exit 4;`,
    'if [ "$topo_gitdir" != "$topo_saved_gitdir" ]; then exit 4; fi &&',
    CHECK_MARKER_UNCHANGED,
    'if [ "$topo_find_status" -ne 0 ]; then exit "$topo_find_status"; fi &&',
    'LC_ALL=C rm -f -- ./.git;',
    'else case "$topo_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$topo_find_status" -ne 0 ]; then exit "$topo_find_status"; fi ;; *) printf \'%s\\n\' "$topo_after" >&2; exit 1 ;; esac; fi;',
    'else',
    markerlessBranch,
    'fi ) || exit $?;',
    'topo_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$topo_target") || exit $?;',
    'case "$topo_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    'if [ "$topo_cur_root" != "$topo_root_meta" ]; then exit 4; fi;',
    'if ! LC_ALL=C rmdir -- "$topo_target"; then',
    'if LC_ALL=C stat -c \'%F\' -- "$topo_target/.git" >/dev/null 2>&1; then exit 4; fi;',
    'topo_after_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$topo_target" 2>/dev/null || true);',
    'if [ -n "$topo_after_root" ] && [ "$topo_after_root" != "$topo_root_meta" ]; then exit 4; fi;',
    'if [ -n "$(LC_ALL=C ls -A -- "$topo_target" 2>/dev/null)" ]; then exit 5; fi;',
    'exit 1;',
    'fi'
  ]
    .filter(Boolean)
    .join(' ')
}

const VERIFY_ADMIN_BACKLINK = [
  'topo_file="$topo_admin/gitdir" &&',
  '[ -f "$topo_file" ] && [ ! -L "$topo_file" ] && [ "$(stat -c "%s" -- "$topo_file")" -le 4096 ] &&',
  'topo_back=$(head -n 1 -- "$topo_file") &&',
  'case "$topo_back" in /*) ;; *) topo_back="$topo_admin/$topo_back" ;; esac &&',
  '[ "${topo_back##*/}" = .git ] &&',
  '[ "${topo_git%/*}" -ef "${topo_back%/*}" ] &&'
]

// An archive hook can restore a git-annex symlink. Only this checkout's own admin directory qualifies.
export const wslArchiveSymlinkMarker = [
  "'symbolic link#'*)",
  'topo_admin=$(CDPATH= cd -P -- "$topo_git" && pwd -P) &&',
  'topo_id=$(stat -c "%d:%i" -- "$topo_admin") &&',
  ...VERIFY_ADMIN_BACKLINK,
  '[ "$(LC_ALL=C stat -c "%F#%d:%i#%i#%z#%s" -- "$topo_git")" = "$topo_meta" ] &&',
  '[ "$(stat -Lc "%d:%i" -- "$topo_git")" = "$topo_id" ] &&',
  'printf "file:symlink:%s\\ngitdir: %s\\n" "$topo_id" "$topo_admin" || printf "other\\n" ;;'
].join(' ')

export function wslAdminIdentityScript(target: string, gitdir: string): string {
  return [
    `CDPATH= cd -P -- ${target}`,
    `topo_admin=$(CDPATH= cd -P -- ${quotePosixShell(gitdir)} && pwd -P)`,
    'topo_id=$(stat -c "%d:%i" -- "$topo_admin")',
    'printf "%s#symlink:%s\\n" "$topo_admin" "$topo_id"'
  ].join(' && ')
}

export const WSL_MARKER_READ_EXIT_1 = 7
export const WSL_MARKER_READ_EXIT_OTHER = 8

export function parseWslCheckoutMarkerOutput(stdout: string): CheckoutMarkerState {
  const newline = stdout.indexOf('\n')
  const header = (newline === -1 ? stdout : stdout.slice(0, newline)).replace(/\r$/, '')
  if (header === 'absent') {
    return { kind: 'absent' }
  }
  if (!header.startsWith('file:')) {
    return { kind: 'other' }
  }
  const ino = header.slice('file:'.length).trim()
  const rest = newline === -1 ? '' : stdout.slice(newline + 1)
  const gitdir = parseGitdirMarkerPayload(rest)
  return ino && gitdir ? { kind: 'file', identity: `${gitdir}#${ino}` } : { kind: 'other' }
}

export function wslCheckoutMarkerReadBody(recognizeAnnexLink = false): string {
  return [
    'topo_meta=$(LC_ALL=C stat -c \'%F#%d:%i#%i#%z#%s\' -- "$topo_git") &&',
    'case "$topo_meta" in',
    ...(recognizeAnnexLink ? [wslArchiveSymlinkMarker] : []),
    "'regular file#'*|'regular empty file#'*)",
    `if [ "\${topo_meta##*#}" -gt ${MAX_GITFILE_BYTES} ]; then printf 'other\\n'; else`,
    'topo_rest=${topo_meta#*#};',
    'topo_rest=${topo_rest%#*#*};',
    'topo_ino=${topo_rest#*#};',
    `${readMarkerLine('"$topo_git"')} &&`,
    'topo_after=$(LC_ALL=C stat -c \'%F#%d:%i#%i#%z#%s\' -- "$topo_git" || exit 4) &&',
    'if [ "$topo_after" = "$topo_meta" ]; then printf \'file:%s\\n%s\\n\' "$topo_ino" "$topo_line"; else printf \'other\\n\'; fi; fi ;;',
    "*) printf 'other\\n' ;;",
    'esac'
  ].join(' ')
}

export function wslUnlockedWorktreeScript(
  repo: string,
  checkout: string,
  gitdir: string,
  common?: string,
  options?: { includeMarker?: boolean; recognizeAnnexLink?: boolean }
): string {
  const unlockedBranch = options?.includeMarker
    ? [
        "printf 'unlocked\\n';",
        `{ ${wslCheckoutMarkerReadBody(options.recognizeAnnexLink)}; } || { topo_rc=$?; [ "$topo_rc" -eq 1 ] && exit ${WSL_MARKER_READ_EXIT_1}; exit ${WSL_MARKER_READ_EXIT_OTHER}; }`
      ].join(' ')
    : 'printf unlocked'
  return [
    `topo_worktrees=${common ?? `${repo}/.git`}/worktrees;`,
    // Resolve bare, linked and separate Git directories inside the same WSL invocation.
    'if [ ! -d "$topo_worktrees" ]; then',
    `CDPATH= cd -P -- ${repo} &&`,
    'topo_common=$(unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE; git rev-parse --git-common-dir) || { printf resolve-common; exit 0; };',
    '[ -n "$topo_common" ] &&',
    'topo_worktrees=$(CDPATH= cd -P -- "$topo_common/worktrees" && pwd -P) || exit 1; fi;',
    `topo_git=${checkout}/.git &&`,
    `topo_admin=$(CDPATH= cd -P -- ${checkout} && CDPATH= cd -P -- ${quotePosixShell(gitdir)} && pwd -P) &&`,
    '[ "${topo_admin%/*}" -ef "$topo_worktrees" ] &&',
    ...VERIFY_ADMIN_BACKLINK,
    'if topo_lock=$(LC_ALL=C stat -c %F -- "$topo_admin/locked" 2>&1); then printf locked; exit 0; fi || exit 1;',
    `case "$topo_lock" in *': No such file or directory') ${unlockedBranch} ;; *) exit 1 ;; esac`
  ].join(' ')
}
