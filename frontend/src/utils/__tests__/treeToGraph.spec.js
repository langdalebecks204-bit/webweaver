import { describe, it, expect } from 'vitest'
import {
  treeToGraph,
  applyVisioHierarchicalLayout,
  clearVisioLayout,
  DEFAULT_INFRASTRUCTURE_TYPES,
  TERMINAL_TYPES,
} from '../treeToGraph'

const tree = [
  {
    id: 1,
    name: '机房A',
    type: 'group',
    status: 'online',
    parent_id: null,
    children: [
      {
        id: 2,
        name: '核心交换机',
        type: 'switch',
        status: 'online',
        latency_ms: 5,
        ip_address: '10.0.0.1',
        parent_id: 1,
        children: [],
      },
      {
        id: 3,
        name: '终端B',
        type: 'terminal',
        status: 'offline',
        latency_ms: null,
        ip_address: '10.0.0.2',
        parent_id: 1,
        children: [],
      },
    ],
  },
]

describe('treeToGraph', () => {
  it('树打平为节点与链接', () => {
    const { nodes, links } = treeToGraph(tree)
    expect(nodes.map((n) => n.id).sort()).toEqual([1, 2, 3])
    expect(links).toContainEqual({ source: 1, target: 2, status: 'online', source_port: null, target_port: null })
    expect(links).toContainEqual({ source: 1, target: 3, status: 'offline', source_port: null, target_port: null })
  })

  it('提取父子端口绑定作为连线端口号', () => {
    const portTree = [
      {
        id: 1,
        name: '核心SW',
        type: 'switch',
        port_count: 24,
        port_bindings: {
          '1': { target_id: 2, type: 'downlink' },
        },
        children: [
          {
            id: 2,
            name: '接入SW',
            type: 'switch',
            port_count: 24,
            uplink_port: 24,
            port_bindings: {},
            children: [],
          },
        ],
      },
    ]
    const { links } = treeToGraph(portTree)
    expect(links.length).toBe(1)
    expect(links[0].source_port).toBe('P1')
    expect(links[0].target_port).toBe('P24')
  })

  it('分组节点状态强制 unknown 且权重随子节点数', () => {
    const { nodes } = treeToGraph(tree)
    const group = nodes.find((n) => n.id === 1)
    expect(group.status).toBe('unknown')
    expect(group.val).toBe(2 * 3 + 8)
    const leaf = nodes.find((n) => n.id === 2)
    expect(leaf.val).toBe(8)
  })

  it('空树返回空', () => {
    const res = treeToGraph([])
    expect(res.nodes).toEqual([])
    expect(res.links).toEqual([])
  })

  it('支持 allowedTypes 过滤，排除终端时仅保留网络骨干设备并移除终端连线', () => {
    const filterTree = [
      {
        id: 1,
        name: '核心机房',
        type: 'group',
        children: [
          {
            id: 2,
            name: '核心交换机',
            type: 'switch',
            children: [
              { id: 3, name: '办公PC-1', type: 'terminal', children: [] },
              { id: 4, name: '门禁摄像头', type: 'camera', children: [] },
              { id: 5, name: '接入交换机-2', type: 'switch', children: [] },
            ],
          },
        ],
      },
    ]

    const { nodes, links } = treeToGraph(filterTree, {
      allowedTypes: DEFAULT_INFRASTRUCTURE_TYPES,
    })

    const nodeIds = nodes.map((n) => n.id)
    expect(nodeIds).toContain(1) // 机房分组保留
    expect(nodeIds).toContain(2) // 核心交换机保留
    expect(nodeIds).toContain(5) // 接入交换机保留
    expect(nodeIds).not.toContain(3) // PC终端过滤
    expect(nodeIds).not.toContain(4) // 摄像头过滤

    // 连线检查
    expect(links.find((l) => l.target === 3)).toBeUndefined()
    expect(links.find((l) => l.target === 4)).toBeUndefined()
    expect(links.find((l) => l.source === 2 && l.target === 5)).toBeTruthy()
  })

  it('过滤终端后自动裁剪无骨干设备的空分组，避免孤立分组节点', () => {
    const filterTree = [
      {
        id: 1,
        name: '机房A',
        type: 'group',
        children: [
          { id: 2, name: '汇聚交换机', type: 'switch', children: [] },
        ],
      },
      {
        id: 10,
        name: '财务科室（纯终端）',
        type: 'group',
        children: [
          { id: 11, name: '财务电脑1', type: 'terminal', children: [] },
          { id: 12, name: '财务打印机', type: 'printer', children: [] },
        ],
      },
    ]

    const { nodes } = treeToGraph(filterTree, {
      allowedTypes: DEFAULT_INFRASTRUCTURE_TYPES,
    })

    const nodeIds = nodes.map((n) => n.id)
    expect(nodeIds).toContain(1)
    expect(nodeIds).toContain(2)
    expect(nodeIds).not.toContain(10) // 纯终端分组被自动裁剪
    expect(nodeIds).not.toContain(11)
    expect(nodeIds).not.toContain(12)
  })

  it('识别核心交换机并将节点排布为以核心为中心的分层同心圆', () => {
    const topologyTree = [
      {
        id: 1,
        name: '机房A',
        type: 'group',
        parent_id: null,
        children: [
          {
            id: 2,
            name: '核心交换机',
            type: 'switch',
            parent_id: 1,
            children: [
              {
                id: 3,
                name: '楼层交换机1',
                type: 'switch',
                parent_id: 2,
                children: [
                  {
                    id: 4,
                    name: 'PC-1',
                    type: 'terminal',
                    parent_id: 3,
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]

    const { nodes, coreNodeId } = treeToGraph(topologyTree)
    expect(coreNodeId).toBe(2)

    const core = nodes.find((n) => n.id === 2)
    expect(core.fx).toBe(0)
    expect(core.fy).toBe(0)
    expect(core.layer).toBe(0)

    // 直连核心的节点（机房A为上级、楼层交换机1为下级）应处于内圈 layer 1
    const groupA = nodes.find((n) => n.id === 1)
    const floorSw = nodes.find((n) => n.id === 3)
    expect(groupA.layer).toBe(1)
    expect(floorSw.layer).toBe(1)
    const r1 = Math.round(Math.hypot(groupA.fx, groupA.fy))
    expect(r1).toBe(220)

    // PC-1 距离核心为 2 跳，应处于外圈 layer 2
    const pc = nodes.find((n) => n.id === 4)
    expect(pc.layer).toBe(2)
    const r2 = Math.round(Math.hypot(pc.fx, pc.fy))
    expect(r2).toBe(420)
  })

  describe('applyVisioHierarchicalLayout', () => {
    it('按自顶向下树深度分配坐标，子节点 fy > 父节点 fy', () => {
      const { nodes, links } = treeToGraph(tree)
      applyVisioHierarchicalLayout(nodes, links)

      const root = nodes.find((n) => n.id === 1)
      const child1 = nodes.find((n) => n.id === 2)
      const child2 = nodes.find((n) => n.id === 3)

      expect(root.fy).toBeLessThan(child1.fy)
      expect(root.fy).toBeLessThan(child2.fy)
      expect(child1.fy).toBe(child2.fy)
      expect(child1.fx).not.toBe(child2.fx)
    })

    it('clearVisioLayout 清理后重置 fx, fy 允许力导向接管', () => {
      const { nodes, links } = treeToGraph(tree)
      applyVisioHierarchicalLayout(nodes, links)
      clearVisioLayout(nodes)
      nodes.forEach((n) => {
        expect(n.fx).toBeUndefined()
        expect(n.fy).toBeUndefined()
      })
    })

    it('存在环形或双向链接时不会死循环，并正常分配所有节点坐标', () => {
      const cyclicNodes = [
        { id: 10, name: '交换机A', type: 'switch' },
        { id: 20, name: '交换机B', type: 'switch' },
        { id: 30, name: '交换机C', type: 'switch' },
      ]
      const cyclicLinks = [
        { source: 10, target: 20 },
        { source: 20, target: 30 },
        { source: 30, target: 10 },
        { source: 20, target: 10 }, // bidirectional edge
      ]

      expect(() => {
        applyVisioHierarchicalLayout(cyclicNodes, cyclicLinks)
      }).not.toThrow()

      for (const n of cyclicNodes) {
        expect(Number.isFinite(n.fx)).toBe(true)
        expect(Number.isFinite(n.fy)).toBe(true)
        expect(n.visioDepth).toBeGreaterThanOrEqual(0)
      }
    })

    it('fishbone 鱼骨总线模式将大量同级叶子节点左右交错排布，不无限横向拉长', () => {
      const nodes = [{ id: 1, name: '接入交换机', type: 'switch' }]
      const links = []
      for (let i = 2; i <= 11; i++) {
        nodes.push({ id: i, name: `AP-${i}`, type: 'ap' })
        links.push({ source: 1, target: i })
      }

      applyVisioHierarchicalLayout(nodes, links, { style: 'fishbone' })
      const leaves = nodes.filter((n) => n.id !== 1)
      const xs = new Set(leaves.map((n) => n.fx))
      const ys = new Set(leaves.map((n) => n.fy))

      // 10 个叶子在鱼骨模式下只有 2 列、5 行
      expect(xs.size).toBe(2)
      expect(ys.size).toBe(5)
      expect(leaves[0]._visioRoute.type).toBe('fishbone')
    })

    it('grid 矩阵折行模式按每行最多 4 个自动折行，控制总宽度', () => {
      const nodes = [{ id: 1, name: '接入交换机', type: 'switch' }]
      const links = []
      for (let i = 2; i <= 11; i++) {
        nodes.push({ id: i, name: `AP-${i}`, type: 'ap' })
        links.push({ source: 1, target: i })
      }

      applyVisioHierarchicalLayout(nodes, links, { style: 'grid', gridCols: 4 })
      const leaves = nodes.filter((n) => n.id !== 1)
      const xs = new Set(leaves.map((n) => n.fx))
      const ys = new Set(leaves.map((n) => n.fy))

      // 10 个叶子按 4 列折行：4 列、3 行
      expect(xs.size).toBe(4)
      expect(ys.size).toBe(3)
      expect(leaves[0]._visioRoute.type).toBe('grid')
    })
  })
})