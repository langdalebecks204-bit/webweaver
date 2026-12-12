export function updateStatus(tree, nodeId, patch) {
  return tree.map((node) => {
    if (node.id === nodeId) return { ...node, ...patch }
    if (node.children && node.children.length) {
      return { ...node, children: updateStatus(node.children, nodeId, patch) }
    }
    return node
  })
}

export function removeNode(tree, nodeId) {
  const result = []
  for (const node of tree) {
    if (node.id === nodeId) continue
    if (node.children && node.children.length) {
      result.push({ ...node, children: removeNode(node.children, nodeId) })
    } else {
      result.push(node)
    }
  }
  return result
}

export function flattenTree(tree) {
  const out = []
  const parentName = new Map()
  const walk = (nodes) => {
    for (const n of nodes) {
      const parent = n.parent_id != null ? parentName.get(n.parent_id) || '' : ''
      out.push({ ...n, parentName: parent })
      parentName.set(n.id, n.name)
      if (n.children && n.children.length) walk(n.children)
    }
  }
  walk(tree)
  return out
}

export function filterDevices(flat, { keyword = '', status = '' } = {}) {
  const kw = keyword.trim().toLowerCase()
  return flat.filter((d) => {
    if (status && d.status !== status) return false
    if (!kw) return true
    return (
      d.name.toLowerCase().includes(kw) ||
      (d.ip_address || '').toLowerCase().includes(kw) ||
      (d.location || '').toLowerCase().includes(kw)
    )
  })
}

const MUTABLE_NODE_FIELDS = [
  'name',
  'type',
  'parent_id',
  'ip_address',
  'mac_address',
  'port',
  'location',
  'status',
  'latency_ms',
  'last_check',
  'port_count',
  'uplink_port',
  'port_bindings',
  'snmp_enabled',
  'snmp_community',
  'snmp_version',
  'snmp_port',
  'image_file',
  'order_index',
]

function hasSameTreeStructure(curList, nextList) {
  if (!Array.isArray(curList) || !Array.isArray(nextList)) return false
  if (curList.length !== nextList.length) return false
  for (let i = 0; i < curList.length; i++) {
    const a = curList[i]
    const b = nextList[i]
    if (!a || !b || a.id !== b.id) return false
    if (!hasSameTreeStructure(a.children || [], b.children || [])) return false
  }
  return true
}

function patchNodesInPlace(curList, nextList) {
  for (let i = 0; i < curList.length; i++) {
    const cur = curList[i]
    const next = nextList[i]
    for (const field of MUTABLE_NODE_FIELDS) {
      if (field === 'port_bindings') {
        const curJson = cur.port_bindings ? JSON.stringify(cur.port_bindings) : ''
        const nextJson = next.port_bindings ? JSON.stringify(next.port_bindings) : ''
        if (curJson !== nextJson) {
          cur.port_bindings = next.port_bindings
        }
      } else if (cur[field] !== next[field]) {
        cur[field] = next[field]
      }
    }
    if (cur.children && cur.children.length && next.children && next.children.length) {
      patchNodesInPlace(cur.children, next.children)
    }
  }
}

/**
 * Merges nextTree into currentTree in-place when node IDs and hierarchy match,
 * avoiding full DOM/tree-store teardown during periodic status polling.
 * Returns true if structural change required replacing the array, false if merged in-place.
 */
export function mergeTreeInPlace(currentTree, nextTree) {
  if (!currentTree || currentTree.length === 0 || !hasSameTreeStructure(currentTree, nextTree)) {
    return true
  }
  patchNodesInPlace(currentTree, nextTree)
  return false
}
