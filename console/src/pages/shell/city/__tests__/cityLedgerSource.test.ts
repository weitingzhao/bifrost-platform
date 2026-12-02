// 2026-12-02, City walk on PROD at 1280 (cockpit/ui-world/ugly-2026-12-02.md item 8): the Table look's Read from column
// showed each room's raw PromQL cut off at "max by (instance) (bif…". It names the source instead; the query stays in the title.
import { describe, expect, it } from 'vitest'
import { sourceName } from '../CityLedger'

describe('the Table look names where a reading comes from', () => {
  it('a Prometheus query by the first metric it reads; a platform path as it is; none as a dash', () => {
    expect(sourceName('max by (instance) (bifrost_node_cpu_cores{job="node"})')).toBe('Prometheus · bifrost_node_cpu_cores')
    expect(sourceName('1 - avg by (instance, cpu) (rate(node_cpu_seconds_total{mode="idle"}[5m]))')).toBe('Prometheus · node_cpu_seconds_total')
    expect(sourceName('max by (node) (kube_node_spec_unschedulable)')).toBe('Prometheus · kube_node_spec_unschedulable')
    expect(sourceName('max by (node, internal_ip) (kube_node_info)')).toBe('Prometheus · kube_node_info')
    expect(sourceName('node_hwmon_temp_celsius * on (instance, chip) group_left (chip_name) node_hwmon_chip_names{chip_name=~"k10temp"}')).toBe('Prometheus · node_hwmon_temp_celsius')
    expect(sourceName('/api/v1/topology?env=prod')).toBe('/api/v1/topology?env=prod')
    expect(sourceName(undefined)).toBe('—')
  })
})
