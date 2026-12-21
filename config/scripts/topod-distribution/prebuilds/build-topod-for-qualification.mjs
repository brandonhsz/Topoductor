import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildTopodNode } from './build-topod-node.mjs'
import { currentTarget } from './server-build-target.mjs'
import { buildTopodNodeJavaScript } from '../server-bundle/topod-node-javascript.mjs'

const sharedJavaScript = join(process.env.RUNNER_TEMP, 'topod-qualification-javascript')
if (process.argv[2] === 'javascript') {
  // Refuse to mix bundles from different checkouts.
  mkdirSync(sharedJavaScript)
  await buildTopodNodeJavaScript(sharedJavaScript)
} else if (process.argv[2] === 'assemble') {
  await buildTopodNode({
    target: currentTarget(),
    outputDir: join(process.cwd(), 'out', 'topod'),
    sharedJavaScript
  })
} else {
  throw new Error('Expected javascript or assemble')
}
