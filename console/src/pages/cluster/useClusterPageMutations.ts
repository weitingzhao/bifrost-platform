import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { ConfirmState, ClusterMutationActuation, ClusterPageMutationsInput, ScaleState } from './clusterMutationTypes'
export type { ConfirmState, ScaleState, ClusterPageMutationsInput } from './clusterMutationTypes'
import { useClusterBootstrapMutations } from './useClusterBootstrapMutations'
import { useClusterNodeMutations } from './useClusterNodeMutations'
import { useClusterWorkloadMutations } from './useClusterWorkloadMutations'

export function useClusterPageMutations(input: ClusterPageMutationsInput) {
  const { selectedNode, setDrawerOpen, setSelectedPod } = input

  const qc = useQueryClient()
  const [actionError, setActionError] = useState<string | null>(null)
  /** Actuation / Auto-Check success summary (may be markdown). */
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [scaleState, setScaleState] = useState<ScaleState | null>(null)

  function handleActuationSuccess(message: string) {
    setActionError(null)
    setConfirmState(null)
    void qc.invalidateQueries({ queryKey: ['cluster'] })
    void qc.invalidateQueries({ queryKey: ['platform', 'audit'] })
    setActionSuccess(message)
  }

  function handleActuationError(err: Error) {
    setConfirmState(null)
    setActionSuccess(null)
    setActionError(err.message)
  }

  function requireConfirm(next: Omit<ConfirmState, 'open'>) {
    setActionError(null)
    setActionSuccess(null)
    setConfirmState({ ...next, open: true })
  }

  const actuation: ClusterMutationActuation = {
    handleActuationSuccess,
    handleActuationError,
    requireConfirm,
    setActionError,
    setScaleState,
    qc,
  }

  const bootstrap = useClusterBootstrapMutations(actuation)
  const workloads = useClusterWorkloadMutations(actuation, setDrawerOpen, setSelectedPod)
  const nodes = useClusterNodeMutations(actuation, selectedNode)

  function actionPending() {
    return (
      bootstrap.ensureMutation.isPending ||
      workloads.restartMutation.isPending ||
      workloads.scaleMutation.isPending ||
      workloads.deletePodMutation.isPending ||
      nodes.wakeNodeMutation.isPending ||
      nodes.powerOffNodeMutation.isPending ||
      nodes.cordonNodeMutation.isPending ||
      nodes.uncordonNodeMutation.isPending ||
      nodes.drainNodeMutation.isPending
    )
  }

  return {
    actionError,
    setActionError,
    actionSuccess,
    setActionSuccess,
    confirmState,
    setConfirmState,
    scaleState,
    setScaleState,
    ensureMutation: bootstrap.ensureMutation,
    restartMutation: workloads.restartMutation,
    scaleMutation: workloads.scaleMutation,
    handleWakeComputeNode: nodes.handleWakeComputeNode,
    handlePowerOffComputeNode: nodes.handlePowerOffComputeNode,
    handleCordonNode: nodes.handleCordonNode,
    handleUncordonNode: nodes.handleUncordonNode,
    handleDrainNode: nodes.handleDrainNode,
    handleScaleComputeWorkload: workloads.handleScaleComputeWorkload,
    handleEnsureNamespaces: bootstrap.handleEnsureNamespaces,
    handleRestartDeployment: workloads.handleRestartDeployment,
    handleDeletePod: workloads.handleDeletePod,
    handleWizardAction: nodes.handleWizardAction,
    actionPending,
  }
}

export type ClusterPageMutations = ReturnType<typeof useClusterPageMutations>
