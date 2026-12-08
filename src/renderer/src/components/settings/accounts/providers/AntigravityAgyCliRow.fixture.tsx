import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { AntigravityAgyCliRow } from './AntigravityAgyCliRow'

export const notInstalled = defineFixture({
  width: 640,
  render: () => (
    <div className="px-5">
      <AntigravityAgyCliRow installed={false} checking={false} onCheckAgain={() => {}} />
    </div>
  )
})
