export function findCoreSwitch(nodes) {
  if (!nodes || nodes.length === 0) return null
  // 1. 优先匹配名称包含“核心”且类型为交换机（switch）的设备
  const namedCore = nodes.find(
    (n) => n.type === 'switch' && n.name && n.name.toLowerCase().includes('核心')
  )
  if (namedCore) return namedCore.id

  // 2. 回退到列表中的第一个交换机
  const firstSwitch = nodes.find((n) => n.type === 'switch')
  if (firstSwitch) return firstSwitch.id

  // 3. 回退到第一个根节点或第一个设备
  return nodes[0].id
}

export const DEFAULT_INFRASTRUCTURE_TYPES = [
  'switch',
  'unmanaged_switch',
  'router',
  'firewall',
  'ap',
  'server',
  'nas',
  'nvr',
  'ups',
]

export const TERMINAL_TYPES = ['terminal', 'camera', 'printer']

export function hasAllowedDescendant(item, allowedSet) {
  if (!allowedSet) return true
  if (item.type !== 'group' && allowedSet.has(item.type)) return true
  if (!item.children || item.children.length === 0) return false
  return item.children.some((child) => hasAllowedDescendant(child, allowedSet))
}

export function treeToGraph(tree, options = {}) {
  const allowedSet = options.allowedTypes ? new Set(options.allowedTypes) : null
  const nodes = []
  const nodeById = new Map()
  const links = []

  function walk(items, parentId = null) {
    for (const node of items || []) {
      if (node.type === 'group') {
        if (allowedSet && !hasAllowedDescendant(node, allowedSet)) {
          continue
        }
      } else if (allowedSet && !allowedSet.has(node.type)) {
        if (node.children && node.children.length > 0) {
          walk(node.children, parentId)
        }
        continue
      }

      const childCount = node.children ? node.children.length : 0
      const graphNode = {
        id: node.id,
        name: node.name,
        type: node.type,
        status: node.type === 'group' ? 'unknown' : node.status || 'unknown',
        latency_ms: node.latency_ms ?? null,
        ip_address: node.ip_address || '',
        val: childCount * 3 + 8,
        port_bindings: node.port_bindings || {},
      }
      nodes.push(graphNode)
      nodeById.set(node.id, graphNode)
      if (parentId !== null) {
        let sourcePort = null
        let targetPort = node.uplink_port ? `P${node.uplink_port}` : null

        // Check if parent has port binding pointing to this child
        const parentNode = nodeById.get(parentId)
        if (parentNode && parentNode.port_bindings) {
          for (const [pKey, binding] of Object.entries(parentNode.port_bindings)) {
            if (binding && binding.target_id === node.id) {
              sourcePort = `P${pKey}`
              break
            }
          }
        }

        // Check if child has port binding pointing to parent
        if (!targetPort && node.port_bindings) {
          for (const [pKey, binding] of Object.entries(node.port_bindings)) {
            if (binding && binding.target_id === parentId) {
              targetPort = `P${pKey}`
              break
            }
          }
        }

        links.push({
          source: parentId,
          target: node.id,
          status: node.status || 'unknown',
          source_port: sourcePort,
          target_port: targetPort,
        })
      }
      if (childCount > 0) walk(node.children, node.id)
    }
  }
  walk(tree)

  if (nodes.length === 0) {
    return { nodes: [], links: [], coreNodeId: null }
  }

  const coreNodeId = findCoreSwitch(nodes)
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))

  // 建立无向邻接表用于构建以核心为根的生成树
  const adj = new Map()
  for (const n of nodes) {
    adj.set(n.id, [])
  }
  for (const l of links) {
    const s = typeof l.source === 'object' ? l.source.id : l.source
    const t = typeof l.target === 'object' ? l.target.id : l.target
    if (adj.has(s) && adj.has(t)) {
      adj.get(s).push(t)
      adj.get(t).push(s)
    }
  }

  // BFS 构建生成树与层级
  const layers = new Map()
  const treeChildren = new Map()
  for (const n of nodes) {
    treeChildren.set(n.id, [])
  }

  const visited = new Set()
  const queue = []

  if (coreNodeId !== null && adj.has(coreNodeId)) {
    layers.set(coreNodeId, 0)
    visited.add(coreNodeId)
    queue.push(coreNodeId)
  }

  while (queue.length > 0) {
    const curr = queue.shift()
    const currLayer = layers.get(curr)
    for (const neighbor of adj.get(curr)) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor)
        layers.set(neighbor, currLayer + 1)
        treeChildren.get(curr).push(neighbor)
        queue.push(neighbor)
      }
    }
  }

  // 处理未连通孤立节点：作为直连分支挂载
  const unvisited = nodes.filter((n) => !visited.has(n.id))
  for (const orphan of unvisited) {
    layers.set(orphan.id, 1)
    treeChildren.get(coreNodeId)?.push(orphan.id)
    visited.add(orphan.id)
  }

  // 计算子树权重（叶子节点数，最少为 1）
  const weightCache = new Map()
  function getSubtreeWeight(id) {
    if (weightCache.has(id)) return weightCache.get(id)
    const children = treeChildren.get(id) || []
    if (children.length === 0) {
      weightCache.set(id, 1)
      return 1
    }
    let sum = 0
    for (const cId of children) {
      sum += getSubtreeWeight(cId)
    }
    weightCache.set(id, sum)
    return sum
  }

  // 核心节点固定位于原点 (0, 0)
  const coreNode = nodeMap.get(coreNodeId)
  if (coreNode) {
    coreNode.x = 0
    coreNode.y = 0
    coreNode.fx = 0
    coreNode.fy = 0
    coreNode.layer = 0
  }

  // 递归按父子扇区分配各层同心圆坐标
  // 各层节点位于同心圆上：R_k = 220 + (k - 1) * 200
  function assignAngles(parentId, startAngle, endAngle) {
    const children = treeChildren.get(parentId) || []
    if (children.length === 0) return

    const totalWeight = children.reduce((acc, cId) => acc + getSubtreeWeight(cId), 0)
    let currentAngle = startAngle

    for (const cId of children) {
      const childWeight = getSubtreeWeight(cId)
      const sectorSpan = (endAngle - startAngle) * (childWeight / totalWeight)
      const midAngle = currentAngle + sectorSpan / 2
      const childLayer = layers.get(cId) ?? 1

      const radius = 220 + (childLayer - 1) * 200
      const x = radius * Math.cos(midAngle)
      const y = radius * Math.sin(midAngle)

      const childNode = nodeMap.get(cId)
      if (childNode) {
        childNode.x = x
        childNode.y = y
        childNode.fx = x
        childNode.fy = y
        childNode.layer = childLayer
      }

      assignAngles(cId, currentAngle, currentAngle + sectorSpan)
      currentAngle += sectorSpan
    }
  }

  if (coreNodeId !== null) {
    assignAngles(coreNodeId, -Math.PI / 2, (3 * Math.PI) / 2)
  }

  for (const n of nodes) {
    if (n.layer === undefined) {
      n.layer = layers.get(n.id) ?? 1
    }
  }

  return { nodes, links, coreNodeId }
}

/**
 * Top-Down Hierarchical layout for Classic Visio mode.
 * Supports two compact styles:
 * - 'fishbone': Leaf nodes under a parent alternate left/right along a central vertical bus.
 * - 'grid': Leaf nodes under a parent wrap into a compact N-column matrix (default max 4 columns).
 */
export function applyVisioHierarchicalLayout(nodes, links, options = {}) {
  if (!nodes || nodes.length === 0) return

  const style = options.style === 'grid' ? 'grid' : 'fishbone'
  const GRID_MAX_COLS = options.gridCols || 4
  const NODE_MIN_WIDTH = 130
  const LEVEL_HEIGHT = 150
  const FISHBONE_OFFSET_X = 95
  const FISHBONE_WIDTH = 300
  const FISHBONE_ROW_HEIGHT = 105
  const GRID_CELL_WIDTH = 130
  const GRID_ROW_HEIGHT = 115
  const BRANCH_LEAF_GAP = 30

  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const childrenMap = new Map(nodes.map((n) => [n.id, []]))
  const parentMap = new Map()

  function getNodeId(endpoint) {
    if (typeof endpoint === 'object' && endpoint !== null) return endpoint.id
    return endpoint
  }

  for (const l of links || []) {
    const s = getNodeId(l.source)
    const t = getNodeId(l.target)
    if (nodeMap.has(s) && nodeMap.has(t) && s !== t) {
      if (!parentMap.has(t)) {
        parentMap.set(t, s)
        childrenMap.get(s).push(t)
      }
    }
  }

  // Identify root nodes (nodes without parent in links)
  let roots = nodes.filter((n) => !parentMap.has(n.id)).map((n) => n.id)
  if (roots.length === 0 && nodes.length > 0) {
    const coreCandidate = nodes.find((n) => n.role === 'gateway' || n.role === 'core')
    roots = [coreCandidate ? coreCandidate.id : nodes[0].id]
  }

  const spanningTreeChildren = new Map(nodes.map((n) => [n.id, []]))
  const depthMap = new Map()
  const visited = new Set()

  // BFS to assign depths and build an acyclic spanning tree
  const queue = []
  for (const rId of roots) {
    depthMap.set(rId, 0)
    visited.add(rId)
    queue.push(rId)
  }

  while (queue.length > 0) {
    const currId = queue.shift()
    const d = depthMap.get(currId) || 0
    const children = childrenMap.get(currId) || []
    for (const cId of children) {
      if (!visited.has(cId)) {
        visited.add(cId)
        depthMap.set(cId, d + 1)
        spanningTreeChildren.get(currId).push(cId)
        queue.push(cId)
      }
    }
  }

  // Handle any remaining unvisited nodes (e.g. disconnected components or isolated cycles)
  for (const n of nodes) {
    if (!visited.has(n.id)) {
      depthMap.set(n.id, 1)
      visited.add(n.id)
      roots.push(n.id)
      queue.push(n.id)
      while (queue.length > 0) {
        const currId = queue.shift()
        const d = depthMap.get(currId) || 1
        const children = childrenMap.get(currId) || []
        for (const cId of children) {
          if (!visited.has(cId)) {
            visited.add(cId)
            depthMap.set(cId, d + 1)
            spanningTreeChildren.get(currId).push(cId)
            queue.push(cId)
          }
        }
      }
    }
  }

  // Helper: partition a node's spanning-tree children into branches (have grandchildren) and leaves
  function partitionChildren(id) {
    const children = spanningTreeChildren.get(id) || []
    const branches = []
    const leaves = []
    for (const cId of children) {
      if ((spanningTreeChildren.get(cId) || []).length > 0) {
        branches.push(cId)
      } else {
        leaves.push(cId)
      }
    }
    return { branches, leaves }
  }

  function getLeafBlockWidth(leafCount) {
    if (leafCount <= 0) return 0
    if (leafCount === 1) return NODE_MIN_WIDTH
    if (style === 'fishbone') return FISHBONE_WIDTH
    const cols = Math.min(GRID_MAX_COLS, leafCount)
    return cols * GRID_CELL_WIDTH
  }

  // Calculate subtree widths using spanningTreeChildren with recursion guard
  const widthMap = new Map()
  const calcVisited = new Set()

  function calcSubtreeWidth(id) {
    if (calcVisited.has(id)) return widthMap.get(id) || NODE_MIN_WIDTH
    calcVisited.add(id)
    const { branches, leaves } = partitionChildren(id)
    if (branches.length === 0 && leaves.length === 0) {
      widthMap.set(id, NODE_MIN_WIDTH)
      return NODE_MIN_WIDTH
    }

    let branchTotal = 0
    for (const bId of branches) {
      branchTotal += calcSubtreeWidth(bId)
    }
    const leafW = getLeafBlockWidth(leaves.length)
    const gap = branches.length > 0 && leaves.length > 0 ? BRANCH_LEAF_GAP : 0
    const w = Math.max(NODE_MIN_WIDTH, branchTotal + gap + leafW)
    widthMap.set(id, w)
    return w
  }

  roots.forEach((rId) => calcSubtreeWidth(rId))

  // Assign X, Y and Visio routing metadata
  const xMap = new Map()
  const yMap = new Map()
  const routeMap = new Map()

  function layoutLeafBlock(leaves, centerX, startY) {
    if (leaves.length === 0) return
    if (leaves.length === 1) {
      const lId = leaves[0]
      xMap.set(lId, centerX)
      yMap.set(lId, startY)
      routeMap.set(lId, { type: 'tree' })
      return
    }

    if (style === 'fishbone') {
      for (let i = 0; i < leaves.length; i++) {
        const lId = leaves[i]
        const col = i % 2 // 0 = left, 1 = right
        const row = Math.floor(i / 2)
        const lx = col === 0 ? centerX - FISHBONE_OFFSET_X : centerX + FISHBONE_OFFSET_X
        const ly = startY + row * FISHBONE_ROW_HEIGHT
        xMap.set(lId, lx)
        yMap.set(lId, ly)
        routeMap.set(lId, {
          type: 'fishbone',
          busX: centerX,
          side: col === 0 ? 'left' : 'right',
        })
      }
      return
    }

    // Grid wrapping style
    const cols = Math.min(GRID_MAX_COLS, leaves.length)
    const blockStartX = centerX - ((cols - 1) * GRID_CELL_WIDTH) / 2
    for (let i = 0; i < leaves.length; i++) {
      const lId = leaves[i]
      const col = i % cols
      const row = Math.floor(i / cols)
      const lx = blockStartX + col * GRID_CELL_WIDTH
      const ly = startY + row * GRID_ROW_HEIGHT
      xMap.set(lId, lx)
      yMap.set(lId, ly)
      routeMap.set(lId, {
        type: 'grid',
        row,
        col,
        cols,
        cellWidth: GRID_CELL_WIDTH,
      })
    }
  }

  function assignPositions(id, left, right, baseY) {
    const x = (left + right) / 2
    xMap.set(id, x)
    yMap.set(id, baseY)
    routeMap.set(id, { type: 'tree' })

    const { branches, leaves } = partitionChildren(id)
    if (branches.length === 0 && leaves.length === 0) return

    const nextY = baseY + LEVEL_HEIGHT
    const branchTotal = branches.reduce((sum, bId) => sum + (widthMap.get(bId) || NODE_MIN_WIDTH), 0)
    const leafW = getLeafBlockWidth(leaves.length)
    const gap = branches.length > 0 && leaves.length > 0 ? BRANCH_LEAF_GAP : 0
    const totalChildWidth = branchTotal + gap + leafW

    let curLeft = left
    if (right - left > totalChildWidth) {
      curLeft = left + (right - left - totalChildWidth) / 2
    }

    for (const bId of branches) {
      const bWidth = widthMap.get(bId) || NODE_MIN_WIDTH
      assignPositions(bId, curLeft, curLeft + bWidth, nextY)
      curLeft += bWidth
    }

    if (leaves.length > 0) {
      curLeft += gap
      const leafCenterX = curLeft + leafW / 2
      layoutLeafBlock(leaves, leafCenterX, nextY)
    }
  }

  let rootLeft = 0
  for (const rId of roots) {
    const rWidth = widthMap.get(rId) || NODE_MIN_WIDTH
    const startY = (depthMap.get(rId) || 0) * LEVEL_HEIGHT + 60
    assignPositions(rId, rootLeft, rootLeft + rWidth, startY)
    rootLeft += rWidth + 40
  }

  // Center around X = 0
  let minX = Infinity
  let maxX = -Infinity
  for (const x of xMap.values()) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
  }
  const centerX = Number.isFinite(minX) ? (minX + maxX) / 2 : 0

  for (const n of nodes) {
    const d = depthMap.get(n.id) || 0
    const rawX = xMap.get(n.id) ?? 0
    const rawY = yMap.get(n.id) ?? (d * LEVEL_HEIGHT + 60)
    const finalX = Math.round(rawX - centerX)
    const finalY = Math.round(rawY)

    const route = routeMap.get(n.id) || { type: 'tree' }
    if (route.busX !== undefined) {
      route.busX = Math.round(route.busX - centerX)
    }

    n.visioX = finalX
    n.visioY = finalY
    n.visioDepth = d
    n._visioRoute = route

    n.x = finalX
    n.y = finalY
    n.fx = finalX
    n.fy = finalY
  }
}

/**
 * Draws a clean orthogonal / fishbone-bus Visio connector between source and target nodes.
 */
export function drawVisioOrthogonalLink(ctx, s, t, color = '#94a3b8') {
  if (!s || !t || s.x === undefined || t.x === undefined) return
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.lineJoin = 'round'
  ctx.beginPath()

  const route = t._visioRoute
  if (route?.type === 'fishbone' && route.busX !== undefined) {
    const busX = route.busX
    ctx.moveTo(s.x, s.y)
    if (Math.abs(s.x - busX) > 2) {
      const turnY = s.y + 38
      ctx.lineTo(s.x, turnY)
      ctx.lineTo(busX, turnY)
    }
    ctx.lineTo(busX, t.y)
    ctx.lineTo(t.x, t.y)
  } else if (route?.type === 'grid' && route.row > 0) {
    // Drop through left gutter between columns so vertical lines never cross upper-row icons
    const gutterX = t.x - (route.cellWidth || 130) * 0.36
    const topDropY = s.y + 38
    const entryY = t.y - 36
    ctx.moveTo(s.x, s.y)
    ctx.lineTo(s.x, topDropY)
    ctx.lineTo(gutterX, topDropY)
    ctx.lineTo(gutterX, entryY)
    ctx.lineTo(t.x, entryY)
    ctx.lineTo(t.x, t.y)
  } else {
    // Standard Visio orthogonal elbow
    if (Math.abs(s.x - t.x) <= 2) {
      ctx.moveTo(s.x, s.y)
      ctx.lineTo(t.x, t.y)
    } else {
      const midY = s.y + (t.y - s.y) * 0.45
      ctx.moveTo(s.x, s.y)
      ctx.lineTo(s.x, midY)
      ctx.lineTo(t.x, midY)
      ctx.lineTo(t.x, t.y)
    }
  }

  ctx.stroke()
  ctx.restore()
}

/**
 * Clears rigid Visio layout coordinates so force-directed animation can resume.
 */
export function clearVisioLayout(nodes) {
  if (!nodes) return
  for (const n of nodes) {
    delete n.fx
    delete n.fy
    delete n._visioRoute
  }
}
