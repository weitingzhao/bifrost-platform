import { useQuery } from '@tanstack/react-query'
import { fetchCluster } from '@/api/cluster'
import { fetchContext, fetchMatrix, fetchSelfHealth, fetchTopology, isAllMatrices } from '@/api/core'
import type { MatrixResponse } from '@/api/matrixTypes'
import { StateRow } from '@/components/layout/consoleLayoutV0'
import { RuntimeMapPage } from '@/domains/foundation/runtime-map/RuntimeMapPage'

function matrixForViewer(
  data: MatrixResponse | { matrices: MatrixResponse[] } | undefined,
  viewerEnv: string,
): MatrixResponse | undefined {
  if (data == null) return undefined
  if (isAllMatrices(data)) return data.matrices.find(row => row.environment === viewerEnv)
  return data
}

/** Hardware and software topology for the console seat (the viewer's environment). No environment picker. */
export function RuntimeMapSection() {
  const healthQ = useQuery({
    queryKey: ['platform', 'self-health', 'runtime-map'],
    queryFn: fetchSelfHealth,
    refetchInterval: 60_000,
  })
  const viewerEnv = healthQ.data?.viewer_env?.trim() ?? ''
  const topologyQ = useQuery({
    queryKey: ['topology', 'viewer', viewerEnv],
    queryFn: () => fetchTopology(viewerEnv),
    enabled: viewerEnv !== '',
    refetchInterval: 60_000,
  })
  const matrixQ = useQuery({
    queryKey: ['matrix', 'viewer', viewerEnv],
    queryFn: () => fetchMatrix(viewerEnv),
    enabled: viewerEnv !== '',
    refetchInterval: 60_000,
  })
  const contextQ = useQuery({
    queryKey: ['ops-context'],
    queryFn: fetchContext,
    staleTime: 60_000,
  })
  const clusterQ = useQuery({
    queryKey: ['cluster', 'summary', 'runtime-map'],
    queryFn: fetchCluster,
    refetchInterval: 60_000,
  })

  const error =
    (topologyQ.error instanceof Error ? topologyQ.error : null) ??
    (matrixQ.error instanceof Error ? matrixQ.error : null)

  // The map draws the page's answer and its sections itself (siblings of the Hosts page); until it can, one row says why.
  if (viewerEnv === '') {
    return healthQ.isError
      ? <StateRow kind="failed" title="The runtime map is not drawn" detail={`self-health could not be read (${healthQ.error instanceof Error ? healthQ.error.message : 'unknown error'}), so the viewer environment is not known.`} onAction={() => void healthQ.refetch()} />
      : <StateRow kind="notwired" title="Waiting for viewer_env from self-health." />
  }
  return (
    <RuntimeMapPage
      topology={topologyQ.data}
      matrix={matrixForViewer(matrixQ.data, viewerEnv)}
      context={contextQ.data}
      clusterSummary={clusterQ.data}
      isLoading={topologyQ.isLoading || matrixQ.isLoading || contextQ.isLoading}
      error={error}
    />
  )
}
