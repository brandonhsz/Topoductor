# Harness Flows

A Harness flow is the step graph Topo runs for a workspace. When the person asks you to change
one, edit it through the CLI, never the files under Topo's data folder:

```text
TOPO harness flow list --json
TOPO harness flow show --flow <id> --json
TOPO harness flow save --file flow.json --summary "<what and why>" --expected-updated-at <updatedAt> --json
```

- Read with `show --json` before editing; write the whole `result.flow` object, changed, to the
  file. Omit `id` to create a flow (`--scope global|repo` applies only then).
- Pass `--expected-updated-at` with the `updatedAt` you read. On `harness_flow_conflict`, read
  again, reapply your change and retry.
- Every save becomes a version the person can restore. Runs in progress do not change.
- Tell the person when the result shows `affectsAllRepos: true` or `activeRuns` above 0, and fix
  the `problems` it lists.

To start a flow from the chat itself (for example from a scheduled automation), run it in the
workspace that will do the work:

```text
TOPO harness start --flow <id> --field <key>=<value> --field <key>=<value>
```

- Every required start field needs a `--field`; `harness_invalid_start` lists what is missing.
- It prints the flow protocol and the first step. Follow it with `status`, `complete` and `wait`
  until the flow ends.
- `harness_run_active` means this workspace already drives a flow; do not start another one.
