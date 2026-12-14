// The hello features Linear serves (connector-cloud-features.ts lists them while it is on): runs
// answer on their issue, rules name people (from=, except=), teams, issues and projects by ref
// (find with `of` marks exact matches; project= is saved only as a ref), whole workspaces as places,
// and bots act through the actions route.
export const LINEAR_CLOUD_FEATURES = [
  'actions',
  'refs',
  'places',
  'triggers.inThread',
  'triggers.people',
  'triggers.except',
  'triggers.project'
] as const
