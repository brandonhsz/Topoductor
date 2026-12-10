// The hello features GitHub serves (connector-cloud-features.ts lists them while it is on): the
// shared verbs, refs and places its rules resolve through, replies as reviews, and every GitHub
// trigger and rule field this cloud matches.
export const GITHUB_CLOUD_FEATURES = [
  'actions',
  'refs',
  'places',
  'review',
  'triggers.inThread',
  'triggers.people',
  'triggers.except',
  'triggers.own',
  'triggers.github2',
  'triggers.workflows',
  'triggers.ci_finished'
] as const
