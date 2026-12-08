package clusterops

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/util/validation"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// The node label action (cluster/node_labels.go until 2026-12-08).

// NodeLabelPrefix is the only label prefix label_node changes. Labels the
// scheduler, CNPG (node-role) or k3s read stay out of reach.
const NodeLabelPrefix = "bifrost.io/"

// LabelNodeRequest sets and removes bifrost.io/ labels of one node.
type LabelNodeRequest struct {
	Set    map[string]string `json:"set"`
	Remove []string          `json:"remove"`
}

// LabelNodeResponse carries each touched key's value before and after (null
// when absent), so calling again with Before undoes the change: a key that
// was absent goes in Remove.
type LabelNodeResponse struct {
	cluster.ActuationResponse
	Before map[string]*string `json:"before"`
	After  map[string]*string `json:"after"`
}

// ErrBadNodeLabel is a request label_node refuses before reaching the cluster.
var ErrBadNodeLabel = errors.New("bad node label request")

// Validate refuses keys outside bifrost.io/, malformed keys and values, a key
// both set and removed, and an empty request.
func (r LabelNodeRequest) Validate() error {
	if len(r.Set) == 0 && len(r.Remove) == 0 {
		return fmt.Errorf("%w: set or remove at least one label", ErrBadNodeLabel)
	}
	check := func(k string) error {
		if !strings.HasPrefix(k, NodeLabelPrefix) {
			return fmt.Errorf("%w: %q is not a %s label", ErrBadNodeLabel, k, NodeLabelPrefix)
		}
		if errs := validation.IsQualifiedName(k); len(errs) > 0 {
			return fmt.Errorf("%w: key %q: %s", ErrBadNodeLabel, k, strings.Join(errs, "; "))
		}
		return nil
	}
	for k, v := range r.Set {
		if err := check(k); err != nil {
			return err
		}
		if errs := validation.IsValidLabelValue(v); len(errs) > 0 {
			return fmt.Errorf("%w: value of %q: %s", ErrBadNodeLabel, k, strings.Join(errs, "; "))
		}
	}
	for _, k := range r.Remove {
		if err := check(k); err != nil {
			return err
		}
		if _, ok := r.Set[k]; ok {
			return fmt.Errorf("%w: %q is both set and removed", ErrBadNodeLabel, k)
		}
	}
	return nil
}

// LabelNode applies the request to the node's labels. Running Pods are not
// touched; only later scheduling reads the labels.
func LabelNode(ctx context.Context, c *cluster.Service, nodeName string, req LabelNodeRequest) (LabelNodeResponse, error) {
	const action = "cluster.node.label"
	resp := LabelNodeResponse{ActuationResponse: cluster.ActuationResponse{Action: action, Target: nodeName, GeneratedAt: time.Now().UTC()}}
	fail := func(err error) (LabelNodeResponse, error) {
		resp.OK, resp.Message = false, err.Error()
		return resp, err
	}
	if err := req.Validate(); err != nil {
		return fail(err)
	}
	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return fail(err)
	}
	node, err := clientset.CoreV1().Nodes().Get(ctx, nodeName, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return fail(fmt.Errorf("node %q not found", nodeName))
		}
		return fail(err)
	}
	value := func(k string) *string {
		if v, ok := node.Labels[k]; ok {
			return &v
		}
		return nil
	}
	resp.Before, resp.After = map[string]*string{}, map[string]*string{}
	changed := false
	for k, v := range req.Set {
		resp.Before[k] = value(k)
		v := v
		resp.After[k] = &v
		if b := resp.Before[k]; b == nil || *b != v {
			changed = true
		}
	}
	for _, k := range req.Remove {
		resp.Before[k] = value(k)
		resp.After[k] = nil
		if resp.Before[k] != nil {
			changed = true
		}
	}
	keys := make([]string, 0, len(resp.Before))
	for k := range resp.Before {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if !changed {
		resp.OK, resp.Message = true, fmt.Sprintf("node %q already has %s as asked", nodeName, strings.Join(keys, ", "))
		return resp, nil
	}
	if node.Labels == nil {
		node.Labels = map[string]string{}
	}
	for k, v := range req.Set {
		node.Labels[k] = v
	}
	for _, k := range req.Remove {
		delete(node.Labels, k)
	}
	if _, err := clientset.CoreV1().Nodes().Update(ctx, node, metav1.UpdateOptions{}); err != nil {
		return fail(err)
	}
	resp.OK, resp.Changed = true, true
	resp.Message = fmt.Sprintf("node %q labels changed: %s", nodeName, describeLabelChange(keys, resp.Before, resp.After))
	return resp, nil
}

// describeLabelChange is "k: before -> after" per key, "-" for absent; the
// audit records it.
func describeLabelChange(keys []string, before, after map[string]*string) string {
	show := func(v *string) string {
		if v == nil {
			return "-"
		}
		return *v
	}
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, fmt.Sprintf("%s: %s -> %s", k, show(before[k]), show(after[k])))
	}
	return strings.Join(parts, "; ")
}
