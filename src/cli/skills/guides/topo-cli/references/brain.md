# Second Brain

The owner keeps one memory shared by every agent Topo launches, on every host. Claude and Codex
get its index at launch; other agents read it here. Inside a workspace it covers the owner's
global facts plus this repo's (or folder workspace's):

```text
TOPO brain index
TOPO brain search --query "<text>" --json
TOPO brain read --page <slug|id>
TOPO brain propose --title "<fact>" --body "<what and why>" --reason "<where you learned it>"
```

- Search before asking the owner something an agent may already know.
- Propose durable facts only: a decision and why, a gotcha, a preference, how something is done
  here. One fact per page; `--page <id>` rewrites an existing page instead of adding a duplicate;
  `--scope global` for facts that hold in every repo. Never secrets or personal data.
- Proposals wait in the owner's inbox (`TOPO brain inbox`). Run `brain approve`, `reject` or
  `forget` only when the owner explicitly asks for that proposal or page.
- Pages sync between the owner's computer and its paired servers; folder-workspace pages stay on
  their host. A search that finds nothing is logged for the owner, so search with the words the
  owner would use.
