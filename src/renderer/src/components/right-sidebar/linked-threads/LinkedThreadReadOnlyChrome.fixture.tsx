import { defineFixture } from '../../../component-fixtures/component-fixture'
import {
  LinkedThreadReadOnlyBadge,
  LinkedThreadReadOnlyComposer
} from './LinkedThreadReadOnlyChrome'
import { LinkedThreadWorkerList } from './LinkedThreadWorkerList'

export const readOnlyChrome = defineFixture({
  width: 340,
  render: () => (
    <div className="flex flex-col bg-background">
      <div className="flex flex-col gap-1.5 border-b border-border px-3 py-2">
        <span className="truncate text-sm font-medium text-foreground">Fix flaky login test</span>
        <LinkedThreadReadOnlyBadge originName="build-box" relayName="office-server" />
      </div>
      <div className="h-24" />
      <LinkedThreadReadOnlyComposer originName="build-box" onConnect={() => {}} />
    </div>
  )
})

export const workerList = defineFixture({
  width: 340,
  render: () => (
    <div className="flex h-[260px] flex-col bg-background">
      <LinkedThreadWorkerList
        onOpen={() => {}}
        listings={[
          {
            relay: { environmentId: 'env-c', name: 'office-server' },
            error: null,
            workers: [
              {
                dispatchId: 'd-1',
                title: 'Fix flaky login test',
                originEnvironmentId: 'env-b',
                originName: 'build-box',
                terminalHandle: 'term_1'
              },
              {
                dispatchId: 'd-2',
                title: 'Port the CLI to Windows paths',
                originEnvironmentId: 'env-w',
                originName: 'windows-runner',
                terminalHandle: 'term_2'
              }
            ]
          },
          { relay: { environmentId: 'env-d', name: 'home-nas' }, error: null, workers: [] }
        ]}
      />
    </div>
  )
})
