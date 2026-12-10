import { useDomainSection } from '@/lib/shell/useHashSection'
import { FlexQueryManagePage } from '@/pages/FlexQueryManagePage'
import { MarketDataManagePage } from '@/pages/MarketDataManagePage'
import { PluginGalleryPage } from '@/pages/PluginGalleryPage'
import { ResearchEnginePage } from '@/pages/ResearchEnginePage'
import { DomainSection } from '@/components/shell/DomainSection'
import { HusbandryStrip } from '@/components/delivery/HusbandryStrip'
import { ActionLink, RelatedLinks } from '@/components/layout/consoleLayoutV0'
import { LAYOUT_V0 } from '@/components/layout/consoleLayoutV0Model'

const HEAD = 'm-0 text-[15px] font-semibold'

export function DataPage() {
  const section = useDomainSection()
  const selected = ['plugins', 'market-data', 'flex', 'research'].includes(section ?? '') ? section : null
  return (
    <div {...LAYOUT_V0} data-tiles="flat" className="flex w-full min-w-0 max-w-[1280px] flex-col gap-6">
      <DomainSection active={selected == null || selected === 'plugins'} id="plugins" label="Plugins"><PluginGalleryPage /></DomainSection>
      {/* The three feeds share one husbandry reading: said once, above them. */}
      {selected !== 'plugins' && <HusbandryStrip />}
      <DomainSection active={selected == null || selected === 'market-data'} id="market-data" label="Market data">
        {selected == null && <h2 className={HEAD}>Market data</h2>}
        <MarketDataManagePage />
      </DomainSection>
      <DomainSection active={selected == null || selected === 'flex'} id="flex" label="IB Flex">
        {selected == null && <h2 className={HEAD}>IB Flex</h2>}
        <FlexQueryManagePage />
      </DomainSection>
      <DomainSection active={selected == null || selected === 'research'} id="research" label="Research">
        {selected == null && <h2 className={HEAD}>Research</h2>}
        <ResearchEnginePage />
      </DomainSection>
      <RelatedLinks><ActionLink href="#infrastructure?section=backup">Storage and backup · System</ActionLink></RelatedLinks>
    </div>
  )
}
