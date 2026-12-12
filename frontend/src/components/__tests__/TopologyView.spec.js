// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

let fgMock
const createMock = vi.hoisted(() => vi.fn())
const exportMock = vi.hoisted(() => vi.fn().mockResolvedValue(true))
let lastCallWasNew

vi.mock('force-graph', () => ({ default: createMock }))

vi.mock('../../api/devices', () => ({
  getDeviceSnmpInterfaces: vi.fn().mockResolvedValue({ data: { interfaces: [] } }),
}))

vi.mock('../../utils/exportTopologyImage', () => ({
  exportFullTopologyImage: exportMock,
}))


const treeMock = vi.hoisted(() => [
  {
    id: 1,
    name: '机房A',
    type: 'group',
    status: 'unknown',
    parent_id: null,
    children: [],
  },
])

vi.mock('../../stores/devices', () => ({
  useDevicesStore: () => reactive({ tree: reactive(treeMock) }),
}))

import TopologyView from '../TopologyView.vue'
import { useDevicesStore } from '../../stores/devices'

function store() {
  return useDevicesStore()
}

describe('TopologyView', () => {
  let wrapper
  beforeEach(() => {
    vi.clearAllMocks()
    if (typeof localStorage !== 'undefined') {
      localStorage.clear()
    }
    treeMock.splice(0, treeMock.length, {
      id: 1,
      name: '机房A',
      type: 'group',
      status: 'unknown',
      parent_id: null,
      children: [],
    })
    let graphStore = { nodes: [], links: [] }
    fgMock = {
      backgroundColor: vi.fn(() => fgMock),
      graphData: vi.fn((...args) => {
        if (args.length) {
          graphStore = args[0]
          return fgMock
        }
        return graphStore
      }),
      nodeRelSize: vi.fn(() => fgMock),
      nodeCanvasObjectMode: vi.fn(() => fgMock),
      nodeCanvasObject: vi.fn(() => fgMock),
      linkCanvasObjectMode: vi.fn(() => fgMock),
      linkCanvasObject: vi.fn(() => fgMock),
      linkColor: vi.fn(() => fgMock),
      linkDirectionalParticles: vi.fn(() => fgMock),
      linkDirectionalParticleSpeed: vi.fn(() => fgMock),
      linkDirectionalParticleWidth: vi.fn(() => fgMock),
      linkDirectionalParticleColor: vi.fn(() => fgMock),
      onNodeHover: vi.fn(() => fgMock),
      width: vi.fn(() => fgMock),
      height: vi.fn(() => fgMock),
      centerAt: vi.fn(() => fgMock),
      zoomToFit: vi.fn(() => fgMock),
      destroy: vi.fn(() => fgMock),
    }
    createMock.mockReturnValue(fgMock)
    createMock.mockImplementation(function () {
      lastCallWasNew = this instanceof createMock
      return fgMock
    })
  })

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
  })

  it('挂载时创建图谱并设置数据与特效', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(lastCallWasNew).toBe(true)
    expect(fgMock.graphData).toHaveBeenCalledTimes(1)
    expect(fgMock.backgroundColor).toHaveBeenCalledWith('#0f172a')
    expect(fgMock.nodeCanvasObjectMode).toHaveBeenCalled()
    expect(fgMock.nodeCanvasObject).toHaveBeenCalled()
    expect(fgMock.onNodeHover).toHaveBeenCalled()
    expect(fgMock.linkDirectionalParticles).toHaveBeenCalled()
    expect(fgMock.linkDirectionalParticleSpeed).toHaveBeenCalled()
    expect(fgMock.linkDirectionalParticleColor).toHaveBeenCalled()
  })

  it('空树时显示空态提示且不创建图谱', async () => {
    treeMock.splice(0, treeMock.length)
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('暂无设备')
    expect(createMock).not.toHaveBeenCalled()
  })

  it('数据异步加载完成后创建图谱', async () => {
    treeMock.splice(0, treeMock.length)
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    expect(createMock).not.toHaveBeenCalled()
    store().tree.push({
      id: 2,
      name: '核心交换机',
      type: 'switch',
      status: 'online',
      latency_ms: 5,
      ip_address: '10.0.0.1',
      parent_id: null,
      children: [],
    })
    await flushPromises()
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(fgMock.graphData).toHaveBeenCalledTimes(1)
  })

  it('标签字号可调整且影响绘制', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const draw = fgMock.nodeCanvasObject.mock.calls[0][0]
    const ctx = { fillStyle: '', font: '', textAlign: '', fillText: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), globalAlpha: 1, shadowColor: '', shadowBlur: 0 }
    const node = { id: 3, name: '节点C', type: 'terminal', status: 'online', val: 8, x: 10, y: 10 }
    draw(node, ctx)
    expect(ctx.font).toBe('10px sans-serif')
    // 修改字号
    const slider = wrapper.findComponent({ name: 'ElSlider' })
    expect(slider.exists()).toBe(true)
    wrapper.vm.labelFontSize = 14
    await flushPromises()
    draw(node, ctx)
    expect(ctx.font).toBe('14px sans-serif')
  })

  it('隐藏标签时非悬停节点不显示文字，悬停节点仍显示', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const draw = fgMock.nodeCanvasObject.mock.calls[0][0]
    const ctx = { fillStyle: '', font: '', textAlign: '', fillText: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), globalAlpha: 1, shadowColor: '', shadowBlur: 0 }
    const node = { id: 3, name: '节点C', type: 'terminal', status: 'online', val: 8, x: 10, y: 10 }
    wrapper.vm.showLabels = false
    await flushPromises()
    draw(node, ctx)
    expect(ctx.fillText).not.toHaveBeenCalledWith('节点C', 10, expect.any(Number))
    // 模拟悬停
    fgMock.onNodeHover.mock.calls[0][0](node)
    draw(node, ctx)
    expect(ctx.fillText).toHaveBeenCalledWith('节点C', 10, expect.any(Number))
  })

  it('拓扑图页渲染字号滑块与显示标签开关', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    expect(wrapper.find('.topo-toolbar').exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'ElSlider' }).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'ElSwitch' }).exists()).toBe(true)
    expect(wrapper.text()).toContain('字号')
    expect(wrapper.text()).toContain('显示标签')
  })

  it('容器尺寸变化时同步画布尺寸', async () => {
    let observerCb = null
    const RealResizeObserver = window.ResizeObserver
    window.ResizeObserver = class {
      constructor(cb) {
        observerCb = cb
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    try {
      wrapper = mount(TopologyView, {
        global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
      })
      await flushPromises()
      expect(createMock).toHaveBeenCalledTimes(1)
      const graph = wrapper.find('.graph').element
      Object.defineProperty(graph, 'clientWidth', { value: 900, configurable: true })
      Object.defineProperty(graph, 'clientHeight', { value: 600, configurable: true })
      observerCb([], {})
      await flushPromises()
      expect(fgMock.width).toHaveBeenCalledWith(900)
      expect(fgMock.height).toHaveBeenCalledWith(600)
    } finally {
      window.ResizeObserver = RealResizeObserver
    }
  })

  it('悬停节点不重置图数据', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const before = fgMock.graphData.mock.calls.length
    fgMock.onNodeHover.mock.calls[0][0]({ id: 1 })
    await flushPromises()
    expect(fgMock.graphData.mock.calls.length).toBe(before)
  })

  it('轮询刷新时复用节点对象保留坐标', async () => {
    treeMock.splice(0, treeMock.length, {
      id: 5,
      name: '核心交换机',
      type: 'switch',
      status: 'online',
      latency_ms: 3,
      ip_address: '10.0.0.5',
      parent_id: null,
      children: [],
    })
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const first = fgMock.graphData.mock.calls[0][0]
    first.nodes[0].x = 123
    first.nodes[0].y = -45
    store().tree[0].status = 'offline'
    await flushPromises()
    const last = fgMock.graphData.mock.calls.at(-1)[0]
    expect(last.nodes[0]).toBe(first.nodes[0])
    expect(last.nodes[0].x).toBe(123)
    expect(last.nodes[0].status).toBe('offline')
  })

  it('节点为大圆点并居中绘制类型图标', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const draw = fgMock.nodeCanvasObject.mock.calls[0][0]
    const baselines = []
    const ctx = {
      get textBaseline() {
        return this._tb
      },
      set textBaseline(v) {
        baselines.push(v)
        this._tb = v
      },
      fillStyle: '', font: '', textAlign: '',
      fillText: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(),
      globalAlpha: 1, shadowColor: '', shadowBlur: 0,
    }
    const node = { id: 3, name: '核心交换机', type: 'switch', status: 'online', val: 8, x: 50, y: 60 }
    draw(node, ctx)
    expect(ctx.arc).toHaveBeenCalledWith(50, 60, 26, 0, 2 * Math.PI, false)
    expect(baselines).toContain('middle')
    expect(ctx.fillText).toHaveBeenCalledWith('🔀', 50, 60)
  })

  it('点击全屏按钮请求全屏，进入全屏后显示返回主页链接', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const wrapEl = wrapper.find('.topology-wrap').element
    const reqSpy = vi.fn()
    wrapEl.requestFullscreen = reqSpy
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => null,
    })
    expect(wrapper.find('.back-home').exists()).toBe(false)
    await wrapper.find('.fullscreen-btn').trigger('click')
    expect(reqSpy).toHaveBeenCalledTimes(1)
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => wrapEl,
    })
    document.dispatchEvent(new Event('fullscreenchange'))
    await flushPromises()
    expect(wrapper.find('.back-home').exists()).toBe(true)
  })

  it('返回主页退出全屏并向外发出 back-home', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const wrapEl = wrapper.find('.topology-wrap').element
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => wrapEl,
    })
    document.dispatchEvent(new Event('fullscreenchange'))
    await flushPromises()
    const exitSpy = vi.fn()
    document.exitFullscreen = exitSpy
    await wrapper.find('.back-home').trigger('click')
    expect(exitSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('back-home')).toBeTruthy()
  })

  it('正确将万兆、2.5G、千兆、百兆、离线与未知映射为对应链路颜色', async () => {
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, ElButton: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()

    const linkColorFn = fgMock.linkColor.mock.calls[0][0]
    expect(linkColorFn({ status: 'offline' })).toBe('#ef4444')
    expect(linkColorFn({ status: 'online', speed_mbps: 10000 })).toBe('#3b82f6')
    expect(linkColorFn({ status: 'online', speed_mbps: 2500 })).toBe('#39ff14')
    expect(linkColorFn({ status: 'online', speed_mbps: 1000 })).toBe('#10b981')
    expect(linkColorFn({ status: 'online', speed_mbps: 100 })).toBe('#f97316')
    expect(linkColorFn({ status: 'online', speed_mbps: 0 })).toBe('#94a3b8')
  })

  it('点击 LLDP 拓扑探测按钮打开发现对话框', async () => {
    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElButton: {
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          LldpDiscoveryModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="lldp-modal-stub" />',
          },
        },
      },
    })
    await flushPromises()
    expect(wrapper.find('.lldp-modal-stub').exists()).toBe(false)
    const lldpBtn = wrapper.findAll('button').find((b) => b.text().includes('LLDP'))
    expect(lldpBtn).toBeTruthy()
    await lldpBtn.trigger('click')
    await flushPromises()
    expect(wrapper.find('.lldp-modal-stub').exists()).toBe(true)
  })

  it('支持在暗黑霓虹与经典 Visio 模式之间切换', async () => {
    localStorage.removeItem('weaver_topology_view_mode')
    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElRadioGroup: {
            props: ['modelValue'],
            emits: ['update:modelValue', 'change'],
            template: '<div class="radio-group-stub"><slot /></div>',
          },
          ElRadioButton: {
            props: ['value'],
            template: '<button class="mode-btn" @click="$parent.$emit(\'change\', value)"><slot /></button>',
          },
          ElButton: true,
          LldpDiscoveryModal: true,
        },
      },
    })
    await flushPromises()
    expect(wrapper.vm.viewMode).toBe('dark-neon')

    wrapper.vm.onViewModeChange('classic-visio')
    await flushPromises()
    expect(wrapper.vm.viewMode).toBe('classic-visio')
    expect(localStorage.getItem('weaver_topology_view_mode')).toBe('classic-visio')
    expect(fgMock.backgroundColor).toHaveBeenCalledWith('#f8fafc')
  })

  it('点击导出高清图片按钮调用 exportFullTopologyImage', async () => {
    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElRadioGroup: true,
          ElRadioButton: true,
          ElButton: {
            template: '<button class="el-btn-stub"><slot /></button>',
          },
          LldpDiscoveryModal: true,
        },
      },
    })
    await flushPromises()
    exportMock.mockClear()
    const exportBtn = wrapper.findAll('.el-btn-stub').find((b) => b.text().includes('导出图片'))
    expect(exportBtn).toBeTruthy()
    await exportBtn.trigger('click')
    await flushPromises()
    expect(exportMock).toHaveBeenCalledTimes(1)
  })

  it('在经典 Visio 模式下后台数据刷新重新应用层级布局', async () => {
    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElRadioGroup: true,
          ElRadioButton: true,
          ElButton: true,
          LldpDiscoveryModal: true,
        },
      },
    })
    await flushPromises()
    wrapper.vm.onViewModeChange('classic-visio')
    await flushPromises()

    // Trigger syncGraphData
    wrapper.vm.syncGraphData()
    const currentNodes = fgMock.graphData().nodes
    expect(currentNodes.length).toBeGreaterThan(0)
    for (const n of currentNodes) {
      expect(Number.isFinite(n.fx)).toBe(true)
      expect(Number.isFinite(n.fy)).toBe(true)
    }
  })

  it('端口标签在经典 Visio 模式与暗黑霓虹模式下使用适配色彩', async () => {
    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElRadioGroup: true,
          ElRadioButton: true,
          ElButton: true,
          LldpDiscoveryModal: true,
        },
      },
    })
    await flushPromises()
    const drawFn = fgMock.linkCanvasObject.mock.calls[0][0]
    expect(typeof drawFn).toBe('function')

    const fillStyles = []
    const strokeStyles = []
    const ctxMock = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      measureText: vi.fn(() => ({ width: 20 })),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      font: '',
      textAlign: '',
      textBaseline: '',
      lineWidth: 1,
      lineJoin: 'miter',
      set fillStyle(val) {
        fillStyles.push(val)
      },
      set strokeStyle(val) {
        strokeStyles.push(val)
      },
    }

    const testLink = {
      source: { x: 0, y: 0 },
      target: { x: 100, y: 100 },
      source_port: 'GE1/0/1',
      target_port: 'GE1/0/2',
    }

    // Default dark-neon mode
    wrapper.vm.showPortLabels = true
    drawFn(testLink, ctxMock)
    expect(fillStyles).toContain('rgba(15, 23, 42, 0.85)')
    expect(strokeStyles).toContain('#38bdf8')

    // Switch to classic-visio mode
    wrapper.vm.viewMode = 'classic-visio'
    fillStyles.length = 0
    strokeStyles.length = 0
    drawFn(testLink, ctxMock)
    expect(fillStyles).toContain('rgba(255, 255, 255, 0.95)')
    expect(strokeStyles).toContain('#cbd5e1')
    expect(fillStyles).toContain('#334155')
  })

  it('在经典 Visio 模式下默认隐藏终端设备，开启 showTerminals 后可恢复展示', async () => {
    treeMock.splice(0, treeMock.length, {
      id: 1,
      name: '核心机房',
      type: 'group',
      parent_id: null,
      children: [
        {
          id: 2,
          name: '核心交换机',
          type: 'switch',
          parent_id: 1,
          children: [
            { id: 3, name: '电脑A', type: 'terminal', parent_id: 2, children: [] },
            { id: 4, name: '接入SW', type: 'switch', parent_id: 2, children: [] },
          ],
        },
      ],
    })

    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElRadioGroup: true,
          ElRadioButton: true,
          ElButton: true,
          ElSelect: true,
          ElOption: true,
          LldpDiscoveryModal: true,
        },
      },
    })
    await flushPromises()

    // 默认暗黑霓虹模式下全部显示（包含电脑A）
    expect(wrapper.vm.graphData.nodes.map((n) => n.id)).toContain(3)

    // 切换到 Visio 模式后默认隐藏终端电脑A
    wrapper.vm.onViewModeChange('classic-visio')
    await flushPromises()
    expect(wrapper.vm.showTerminals).toBe(false)
    expect(wrapper.vm.graphData.nodes.map((n) => n.id)).not.toContain(3)
    expect(wrapper.vm.graphData.nodes.map((n) => n.id)).toContain(2)
    expect(wrapper.vm.graphData.nodes.map((n) => n.id)).toContain(4)

    // 开启显示终端开关
    wrapper.vm.showTerminals = true
    await flushPromises()
    expect(wrapper.vm.graphData.nodes.map((n) => n.id)).toContain(3)
  })

  it('修改 visioDeviceTypes 筛选时自动持久化到 localStorage', async () => {
    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElRadioGroup: true,
          ElRadioButton: true,
          ElButton: true,
          ElSelect: true,
          ElOption: true,
          LldpDiscoveryModal: true,
        },
      },
    })
    await flushPromises()

    wrapper.vm.visioDeviceTypes = ['switch', 'router']
    wrapper.vm.onVisioTypesChange()

    const saved = localStorage.getItem('weaver_topology_visio_types')
    expect(saved).toBe(JSON.stringify(['switch', 'router']))
  })

  it('经典 Visio 模式支持在鱼骨总线与矩阵折行布局间切换并持久化偏好', async () => {
    wrapper = mount(TopologyView, {
      global: {
        stubs: {
          ElSlider: true,
          ElSwitch: true,
          ElRadioGroup: true,
          ElRadioButton: true,
          ElButton: true,
          ElSelect: true,
          ElOption: true,
          LldpDiscoveryModal: true,
        },
      },
    })
    await flushPromises()

    expect(wrapper.vm.visioLayoutStyle).toBe('fishbone')
    wrapper.vm.onViewModeChange('classic-visio')
    await flushPromises()

    wrapper.vm.onVisioLayoutChange('grid')
    await flushPromises()
    expect(wrapper.vm.visioLayoutStyle).toBe('grid')
    expect(localStorage.getItem('weaver_topology_visio_layout')).toBe('grid')
  })

  it('轮询刷新状态时不重置视角中心与缩放', async () => {
    treeMock.splice(0, treeMock.length, {
      id: 5,
      name: '核心交换机',
      type: 'switch',
      status: 'online',
      latency_ms: 3,
      ip_address: '10.0.0.5',
      parent_id: null,
      children: [],
    })
    wrapper = mount(TopologyView, {
      global: { stubs: { ElSlider: true, ElSwitch: true, LldpDiscoveryModal: true } },
    })
    await flushPromises()
    const centerCallsAfterMount = fgMock.centerAt.mock.calls.length
    const zoomCallsAfterMount = fgMock.zoomToFit.mock.calls.length

    store().tree[0].status = 'offline'
    store().tree[0].latency_ms = null
    await flushPromises()

    expect(fgMock.centerAt.mock.calls.length).toBe(centerCallsAfterMount)
    expect(fgMock.zoomToFit.mock.calls.length).toBe(zoomCallsAfterMount)
  })
})