// CI release builds substitute telemetry credentials; contributor builds use null and console-mirror only.
// No runtime env fallback: shell exports must not enable telemetry transmission.
declare const TOPO_BUILD_IDENTITY: 'stable' | 'rc' | null
declare const TOPO_POSTHOG_WRITE_KEY: string | null

// CI supplies the diagnostics token endpoint; null disables upload in contributor builds.
// TOPO_DIAGNOSTICS_TOKEN_URL overrides it for developers testing packaged builds against staging.
declare const TOPO_DIAGNOSTICS_TOKEN_URL: string | null

// Self-hosted relay origin baked in by the builder (cloud/apps/relay-edge solo Worker); null uses Topo Cloud's relay.
declare const TOPO_SOLO_RELAY_URL: string | null

// Self-hosted Topo Cloud (cloud/apps/topo-cloud) origins baked in by the builder; null uses the default cloud.
declare const TOPO_CLOUD_API_URL: string | null
declare const TOPO_CONNECTOR_URL: string | null

// Push gateway origin (cloud/apps/push) baked in by the builder; null falls back to Topo Cloud, which refuses push.
declare const TOPO_PUSH_GATEWAY_URL: string | null

// Claude artifact store Worker origin (cloud/apps/artifact-store) baked in by the builder; null leaves copies unavailable.
declare const TOPO_CLAUDE_ARTIFACT_STORE_URL: string | null

// Full commit the build was made from (`git rev-parse HEAD`); official skill installs pin to it.
declare const TOPO_BUILD_COMMIT: string
