package clusterops

import (
	"context"
	"fmt"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// The node actions cordon, uncordon and drain (cluster/node_lifecycle.go
// until 2026-12-08). The kubectl drain itself stays cluster's
// (DrainNodeKubectl), which computenodes' power off runs through too.

// CordonNode marks the node unschedulable.
func CordonNode(ctx context.Context, c *cluster.Service, nodeName string) (cluster.ActuationResponse, error) {
	now := time.Now().UTC()
	target := nodeName

	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.cordon", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	node, err := clientset.CoreV1().Nodes().Get(ctx, nodeName, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return cluster.ActuationResponse{OK: false, Action: "cluster.node.cordon", Target: target, Message: fmt.Sprintf("node %q not found", nodeName), GeneratedAt: now}, err
		}
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.cordon", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	if node.Spec.Unschedulable {
		return cluster.ActuationResponse{
			OK:          true,
			Action:      "cluster.node.cordon",
			Target:      target,
			Changed:     false,
			Message:     fmt.Sprintf("node %q already cordoned", nodeName),
			GeneratedAt: now,
		}, nil
	}

	node.Spec.Unschedulable = true
	_, err = clientset.CoreV1().Nodes().Update(ctx, node, metav1.UpdateOptions{})
	if err != nil {
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.cordon", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	return cluster.ActuationResponse{
		OK:          true,
		Action:      "cluster.node.cordon",
		Target:      target,
		Changed:     true,
		Message:     fmt.Sprintf("node %q cordoned — new pods will not schedule", nodeName),
		GeneratedAt: now,
	}, nil
}

// UncordonNode marks the node schedulable again.
func UncordonNode(ctx context.Context, c *cluster.Service, nodeName string) (cluster.ActuationResponse, error) {
	now := time.Now().UTC()
	target := nodeName

	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.uncordon", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	node, err := clientset.CoreV1().Nodes().Get(ctx, nodeName, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return cluster.ActuationResponse{OK: false, Action: "cluster.node.uncordon", Target: target, Message: fmt.Sprintf("node %q not found", nodeName), GeneratedAt: now}, err
		}
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.uncordon", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	if !node.Spec.Unschedulable {
		return cluster.ActuationResponse{
			OK:          true,
			Action:      "cluster.node.uncordon",
			Target:      target,
			Changed:     false,
			Message:     fmt.Sprintf("node %q already schedulable", nodeName),
			GeneratedAt: now,
		}, nil
	}

	node.Spec.Unschedulable = false
	_, err = clientset.CoreV1().Nodes().Update(ctx, node, metav1.UpdateOptions{})
	if err != nil {
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.uncordon", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	return cluster.ActuationResponse{
		OK:          true,
		Action:      "cluster.node.uncordon",
		Target:      target,
		Changed:     true,
		Message:     fmt.Sprintf("node %q uncordoned — scheduling re-enabled", nodeName),
		GeneratedAt: now,
	}, nil
}

// DrainNode evicts the node's workloads; a node that is not Ready is drained
// only with req.Force.
func DrainNode(ctx context.Context, c *cluster.Service, nodeName string, req cluster.DrainNodeRequest) (cluster.ActuationResponse, error) {
	now := time.Now().UTC()
	target := nodeName

	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.drain", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	node, err := clientset.CoreV1().Nodes().Get(ctx, nodeName, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return cluster.ActuationResponse{OK: false, Action: "cluster.node.drain", Target: target, Message: fmt.Sprintf("node %q not found", nodeName), GeneratedAt: now}, err
		}
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.drain", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	if cluster.NodeReadyStatus(node) != "Ready" && !req.Force {
		return cluster.ActuationResponse{
			OK:          false,
			Action:      "cluster.node.drain",
			Target:      target,
			Message:     fmt.Sprintf("node %q is not Ready — pass force in body to drain anyway", nodeName),
			GeneratedAt: now,
		}, fmt.Errorf("node not Ready")
	}

	if err := c.DrainNodeKubectl(ctx, nodeName, req); err != nil {
		return cluster.ActuationResponse{OK: false, Action: "cluster.node.drain", Target: target, Message: err.Error(), GeneratedAt: now}, err
	}

	return cluster.ActuationResponse{
		OK:          true,
		Action:      "cluster.node.drain",
		Target:      target,
		Changed:     true,
		Message:     fmt.Sprintf("drained node %q — workloads evicted", nodeName),
		GeneratedAt: now,
	}, nil
}
