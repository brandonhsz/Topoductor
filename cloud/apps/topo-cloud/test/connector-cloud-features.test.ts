import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { connectorCloudFeatures } from '../src/connector/connector-cloud-features'
import {
  CONNECTOR_SOURCE_HANDLERS,
  type ConnectorSourceHandler
} from '../src/connector/connector-source-handlers'
import { useFreshCloudDatabase } from './cloud-test-server'
import { ConnectorHost, TEST_SECRET_KEY, useConnectorTestEnv } from './connector-host'
import { LINEAR_ENV } from './fake-linear'

const BASE = { TOPO_CLOUD_SECRET_KEY: TEST_SECRET_KEY }
const GITHUB = {
  GITHUB_APP_ID: '424242',
  GITHUB_APP_SLUG: 'topo-bots',
  GITHUB_APP_CLIENT_ID: 'Iv1.testclient',
  GITHUB_APP_CLIENT_SECRET: 'test-client-secret',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nnot-read-here\\n-----END PRIVATE KEY-----',
  GITHUB_APP_WEBHOOK_SECRET: 'test-webhook-secret'
}
const SLACK = { TOPO_CLOUD_PUBLIC_URL: 'https://cloud.example.test' }
const LINEAR = LINEAR_ENV

// Shared: what a machine applies to every source at once. Each source's own follow it while it is on.
const SHARED = [
  'actions',
  'refs',
  'places',
  'triggers.people',
  'triggers.except',
  'triggers.inThread'
]
const GITHUB_OWN = [
  'review',
  'triggers.own',
  'triggers.github2',
  'triggers.workflows',
  'triggers.ci_finished'
]
const SLACK_OWN = ['slack.teams', 'sends.mentioned']
const LINEAR_OWN = ['triggers.project']

const asEnv = (vars: Record<string, string>) => ({ NODE_ENV: 'test', ...vars }) as NodeJS.ProcessEnv
const features = (env: Record<string, string>) =>
  [...connectorCloudFeatures(asEnv({ ...BASE, ...env }))].sort()
const expected = (...lists: string[][]) =>
  [...new Set(['bots.pages', 'webhooks', ...lists.flat()])].sort()

describe('the hello answer’s features, by the sources that are on', () => {
  it('lists no source feature while no source is on', () => {
    expect(features({})).toEqual(expected())
    expect(connectorCloudFeatures(asEnv({}))).toEqual(['bots.pages'])
  })

  it('lists each source alone with the shared features it serves', () => {
    expect(features(GITHUB)).toEqual(expected(SHARED, GITHUB_OWN))
    expect(features(SLACK)).toEqual(expected(SHARED, SLACK_OWN))
    expect(features(LINEAR)).toEqual(expected(SHARED, LINEAR_OWN))
  })

  it('lists every pair and all three together', () => {
    expect(features({ ...GITHUB, ...SLACK })).toEqual(expected(SHARED, GITHUB_OWN, SLACK_OWN))
    expect(features({ ...GITHUB, ...LINEAR })).toEqual(expected(SHARED, GITHUB_OWN, LINEAR_OWN))
    expect(features({ ...SLACK, ...LINEAR })).toEqual(expected(SHARED, SLACK_OWN, LINEAR_OWN))
    expect(features({ ...GITHUB, ...SLACK, ...LINEAR })).toEqual(
      expected(SHARED, GITHUB_OWN, SLACK_OWN, LINEAR_OWN)
    )
  })

  it('follows each source’s switch', () => {
    const all = { ...GITHUB, ...SLACK, ...LINEAR }
    expect(features({ ...all, TOPO_CLOUD_GITHUB: '0' })).toEqual(
      expected(SHARED, SLACK_OWN, LINEAR_OWN)
    )
    expect(features({ ...all, TOPO_CLOUD_SLACK: '0' })).toEqual(
      expected(SHARED, GITHUB_OWN, LINEAR_OWN)
    )
    expect(features({ ...all, TOPO_CLOUD_LINEAR: '0' })).toEqual(
      expected(SHARED, GITHUB_OWN, SLACK_OWN)
    )
    // Webhooks off leaves the sources on; no secret key turns every source off with them.
    expect(features({ ...all, TOPO_CLOUD_WEBHOOKS: '0' })).not.toContain('webhooks')
    expect(features({ ...all, TOPO_CLOUD_WEBHOOKS: '0' })).toContain('refs')
    expect(connectorCloudFeatures(asEnv(all))).toEqual(['bots.pages'])
  })

  describe('a source that serves less', () => {
    const partial: ConnectorSourceHandler = {
      enabled: () => true,
      features: ['actions', 'triggers.inThread', 'own.feature']
    }
    beforeEach(() => {
      CONNECTOR_SOURCE_HANDLERS.discord = partial
    })
    afterEach(() => {
      delete CONNECTOR_SOURCE_HANDLERS.discord
    })

    it('drops a shared feature any enabled source lacks, and keeps its own', () => {
      expect(features({})).toEqual(expected(['actions', 'triggers.inThread', 'own.feature']))
      expect(features({ ...GITHUB, ...SLACK, ...LINEAR })).toEqual(
        expected(
          ['actions', 'triggers.inThread', 'own.feature'],
          GITHUB_OWN,
          SLACK_OWN,
          LINEAR_OWN
        )
      )
    })
  })
})

describe('PUT /v1/connector/hello', () => {
  useFreshCloudDatabase()
  const saved = { ...process.env }
  beforeEach(() => {
    useConnectorTestEnv()
    Object.assign(process.env, GITHUB, LINEAR)
  })
  afterEach(() => {
    process.env = { ...saved }
  })

  it('answers what every source that is on serves', async () => {
    const host = await ConnectorHost.signIn()
    // Set after sign-in: the browser pages check their origin against it.
    Object.assign(process.env, SLACK)
    const hello = await host.hello()
    expect([...(hello.json.features as string[])].sort()).toEqual(
      expected(SHARED, GITHUB_OWN, SLACK_OWN, LINEAR_OWN)
    )
  })
})
