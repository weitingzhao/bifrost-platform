import { useMutation } from '@tanstack/react-query'
import { ensureBifrostNamespaces } from '@/api/clusterActuation'
import type { ClusterMutationActuation } from './clusterMutationTypes'

export function useClusterBootstrapMutations(actuation: ClusterMutationActuation) {
  const { handleActuationSuccess, handleActuationError, requireConfirm } = actuation

  const ensureMutation = useMutation({
    mutationFn: ensureBifrostNamespaces,
    onSuccess: data => handleActuationSuccess(data.message),
    onError: handleActuationError,
  })

  function handleEnsureNamespaces() {
    requireConfirm({
      title: 'Ensure Bifrost namespaces',
      message:
        'This creates missing Bifrost namespaces from clusters.yaml. Existing namespaces are left unchanged.',
      confirmLabel: 'Ensure namespaces',
      action: () => ensureMutation.mutate(),
    })
  }

  return {
    ensureMutation,
    handleEnsureNamespaces,
  }
}
