import { IbGatewayManagePage } from '@/pages/IbGatewayManagePage'
import { LAYOUT_V0 } from '@/components/layout/consoleLayoutV0Model'
import { IbBusStatus } from '@/pages/shell/ib/IbBusStatus'

export function IbPage() {
  return (
    <div {...LAYOUT_V0} data-tiles="flat" className="flex w-full min-w-0 max-w-[1280px] flex-col gap-6">
      <IbGatewayManagePage />
      <IbBusStatus />
    </div>
  )
}
