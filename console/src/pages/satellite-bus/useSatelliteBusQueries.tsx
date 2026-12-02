import 'react'
import '@tanstack/react-query'
import '@bifrost/ui'
import '@/api/core'
import '@/api/cluster'

import '@/components/StatusLamp'
import '@/hooks/usePlatformAuth'

import '@/lib/activity/activityPageFocus'
import '@/components/activity/useInFlightBusWorkload'
import '@/lib/satellite/socketHealthSemantics'
import '@/lib/satellite/tradeApiTargets'


/** A Trade environment the bus pages key rows by; which ones exist comes from the environment registry. */
export type TradeEnv = 'dev' | 'stg' | 'prod'
