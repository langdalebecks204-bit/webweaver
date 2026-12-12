<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useAuthStore } from '../stores/auth'
import { useDevicesStore } from '../stores/devices'
import { useSettingsStore } from '../stores/settings'
import { useExternalStore } from '../stores/external'
import DeviceTree from '../components/DeviceTree.vue'
import DeviceTable from '../components/DeviceTable.vue'
import DeviceDetail from '../components/DeviceDetail.vue'
import UsersPanel from '../components/UsersPanel.vue'
import BackupPanel from '../components/BackupPanel.vue'
import UpdatePanel from '../components/UpdatePanel.vue'
import DeviceHistory from '../components/DeviceHistory.vue'
import TopologyView from '../components/TopologyView.vue'
import PortBindingDialog from '../components/PortBindingDialog.vue'
import SwitchPortsModal from '../components/SwitchPortsModal.vue'
import AssetsPanel from '../components/AssetsPanel.vue'
import { allTypeOptions, typeLabel } from '../utils/deviceTypes'
import { flattenTree } from '../stores/devicesHelpers'

const router = useRouter()
const auth = useAuthStore()
const store = useDevicesStore()
const settings = useSettingsStore()
const external = useExternalStore()

const activeTab = ref('devices')
const viewMode = ref('tree')
const historyDevice = ref(null)
const detailDevice = ref(null)
const snmpDevice = ref(null)
const snmpModalVisible = ref(false)
const targetDialogVisible = ref(false)
const targetEditing = ref(null)
const targetForm = ref({ name: '', ip_address: '', domain: '', port: null })
const deviceDialogVisible = ref(false)
const deviceSubmitting = ref(false)
const deviceEditing = ref(null)
const deviceForm = ref({ name: '', type: 'group', ip_address: '', mac_address: '', port: null, location: '', port_count: null, uplink_port: null, port_bindings: {}, snmp_enabled: true, snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161 })
const deviceCandidates = ref([])
const portDialogVisible = ref(false)
const portChildDevices = ref([])
const portParentDevices = computed(() => {
  if (!deviceEditing.value) return []
  const flat = flattenTree(store.tree)
  const flatMap = new Map(flat.map((d) => [d.id, d]))
  const pId = deviceEditing.value.parent_id ?? null

  let nearestParentId = null
  let curr = pId
  while (curr) {
    const d = flatMap.get(curr)
    if (!d) break
    if (d.type !== 'group') {
      nearestParentId = d.id
      break
    }
    curr = d.parent_id
  }

  const candidates = deviceCandidates.value.filter((c) => {
    const d = flatMap.get(c.id)
    return d ? d.type !== 'group' : true
  })

  return candidates
    .map((c) => ({
      id: c.id,
      name: c.name,
      isParent: c.id === (nearestParentId || pId),
    }))
    .sort((a, b) => (b.isParent ? 1 : 0) - (a.isParent ? 1 : 0))
})
const portParentDevice = computed(() => {
  return portParentDevices.value.find((d) => d.isParent) || null
})
const isAdmin = computed(() => auth.user?.role === 'admin')

const typeOptions = computed(() => allTypeOptions(settings.builtinTypes, settings.customTypes))

let refreshTimer
const expandedKeys = ref([])
const expandedKeysInitialized = ref(false)
const expandedSet = new Set()

function collectParentIds(nodes, out = []) {
  for (const n of nodes || []) {
    if (n.children && n.children.length > 0) {
      out.push(n.id)
      collectParentIds(n.children, out)
    }
  }
  return out
}

function initExpandedKeysIfNeeded(tree) {
  if (expandedKeysInitialized.value || !tree || tree.length === 0) return
  expandedKeysInitialized.value = true
  const ids = collectParentIds(tree)
  for (const id of ids) expandedSet.add(id)
  expandedKeys.value = ids
}

watch(
  () => store.tree,
  (tree) => {
    if (!expandedKeysInitialized.value) {
      initExpandedKeysIfNeeded(tree)
    } else {
      expandedKeys.value = [...expandedSet]
    }
  },
  { immediate: true }
)

function onNodeExpand(data) {
  if (!data || data.id == null) return
  expandedSet.add(data.id)
}

function onNodeCollapse(data) {
  if (!data || data.id == null) return
  expandedSet.delete(data.id)
}

onMounted(async () => {
  await auth.loadMe()
  await store.load()
  initExpandedKeysIfNeeded(store.tree)
  await external.load()
  if (auth.user?.role === 'admin') {
    await settings.loadInterval()
    await settings.loadPingParams()
  }
  await settings.loadTypes()
  refreshTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    store.load()
    external.load()
  }, 30000)
})

onUnmounted(() => {
  clearInterval(refreshTimer)
})

function onLogout() {
  auth.logout()
  router.push('/login')
}

const newTypeName = ref('')
const typesExpanded = ref(false)

async function onAddCustomType() {
  const name = (newTypeName.value || '').trim()
  if (!name) return
  try {
    await settings.addType(name)
    newTypeName.value = ''
    ElMessage.success('已添加')
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '添加失败')
  }
}

async function onRemoveCustomType(name) {
  try {
    await ElMessageBox.confirm(
      `删除类型"${name}"后，该类型下的设备将改为"终端"，继续？`,
      '删除类型',
      { type: 'warning' }
    )
  } catch {
    return
  }
  try {
    await settings.removeType(name)
    ElMessage.success('已删除')
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '删除失败')
  }
}

async function onCreateRoot() {
  try {
    const { value } = await ElMessageBox.prompt('请输入分组名称', '新增根分组', {
      confirmButtonText: '创建',
      cancelButtonText: '取消',
      inputPattern: /\S+/,
      inputErrorMessage: '分组名称不能为空',
    })
    await store.create({ name: value, type: 'group' })
  } catch (error) {
    if (error === 'cancel' || error === 'close') return
    ElMessage.error(error.response?.data?.detail || '创建失败')
  }
}

async function onRecheckAll() {
  try {
    await Promise.all([store.recheckAll(), external.checkAll()])
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '巡检失败')
  }
}

async function onSaveInterval() {
  try {
    await settings.saveInterval(settings.pollIntervalMinutes)
    ElMessage.success('已保存')
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '保存失败')
  }
}

async function onSavePingParams() {
  try {
    await settings.savePingParams(settings.pingCount, settings.pingPacketSize)
    ElMessage.success('已保存')
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '保存失败')
  }
}

function openCreateTarget() {
  targetEditing.value = null
  targetForm.value = { name: '', ip_address: '', domain: '', port: null }
  targetDialogVisible.value = true
}

function openEditTarget(t) {
  targetEditing.value = t
  targetForm.value = {
    name: t.name,
    ip_address: t.ip_address || '',
    domain: t.domain || '',
    port: t.port ?? null,
  }
  targetDialogVisible.value = true
}

async function onSaveTarget() {
  const payload = {
    name: targetForm.value.name,
    ip_address: targetForm.value.ip_address || null,
    domain: targetForm.value.domain || null,
    port: targetForm.value.port || null,
  }
  try {
    if (targetEditing.value) {
      await external.update(targetEditing.value.id, payload)
    } else {
      await external.create(payload)
    }
    targetDialogVisible.value = false
    ElMessage.success('已保存')
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '保存失败')
  }
}

async function onDeleteTarget(t) {
  try {
    await ElMessageBox.confirm(`确定删除外网目标「${t.name}」？`, '删除确认')
  } catch (error) {
    return
  }
  try {
    await external.remove(t.id)
    ElMessage.success('已删除')
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '删除失败')
  }
}

async function onExternalCheckAll() {
  try {
    await external.checkAll()
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '检测失败')
  }
}

function collectDeviceDescendantIds(node, acc) {
  if (!node.children) return acc
  for (const c of node.children) {
    acc.add(c.id)
    collectDeviceDescendantIds(c, acc)
  }
  return acc
}

function openDeviceEdit(device) {
  const descendants = collectDeviceDescendantIds(device, new Set([device.id]))
  const candidates = []
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      if (descendants.has(n.id)) continue
      candidates.push({ id: n.id, name: n.name, depth })
      if (n.children && n.children.length) walk(n.children, depth + 1)
    }
  }
  walk(store.tree, 0)
  deviceCandidates.value = candidates
  deviceEditing.value = device
  function collectDescendantDevices(node, result = []) {
    if (!node.children) return result
    for (const c of node.children) {
      if (c.type !== 'group') {
        result.push({ id: c.id, name: c.name })
      }
      collectDescendantDevices(c, result)
    }
    return result
  }
  const childList = collectDescendantDevices(device)
  portChildDevices.value = childList.length ? childList : (device.children || []).map((c) => ({ id: c.id, name: c.name }))
  deviceForm.value = {
    name: device.name,
    type: device.type,
    ip_address: device.ip_address || '',
    mac_address: device.mac_address || '',
    port: device.port,
    location: device.location || '',
    port_count: device.port_count ?? null,
    uplink_port: device.uplink_port ?? null,
    port_bindings: device.port_bindings ?? {},
    snmp_enabled: device.snmp_enabled ?? true,
    snmp_community: device.snmp_community || 'public',
    snmp_version: device.snmp_version || 'v2c',
    snmp_port: device.snmp_port || 161,
  }
  deviceDialogVisible.value = true
}

function openPortDialog() {
  portDialogVisible.value = true
}

function onPortBindingsSave(bindings) {
  deviceForm.value.port_bindings = bindings
}

function onDetailUpdated(updatedDevice) {
  if (updatedDevice && detailDevice.value && updatedDevice.id === detailDevice.value.id) {
    detailDevice.value = { ...detailDevice.value, ...updatedDevice }
  }
  store.load()
}

async function onSaveDevice() {
  if (deviceSubmitting.value) return
  deviceSubmitting.value = true
  const parentId = deviceEditing.value.parent_id
  const payload = {
    ...deviceForm.value,
    parent_id: parentId,
    ip_address: deviceForm.value.ip_address || null,
    mac_address: deviceForm.value.mac_address || null,
    port: deviceForm.value.port || null,
    location: deviceForm.value.location || null,
    port_count: deviceForm.value.port_count,
    uplink_port: deviceForm.value.uplink_port,
    port_bindings: Object.keys(deviceForm.value.port_bindings).length ? deviceForm.value.port_bindings : null,
    snmp_enabled: deviceForm.value.snmp_enabled ?? true,
  }
  try {
    await store.update(deviceEditing.value.id, payload)
    deviceDialogVisible.value = false
    ElMessage.success('已保存')
  } catch (error) {
    ElMessage.error(error.response?.data?.detail || '保存失败')
  } finally {
    deviceSubmitting.value = false
  }
}
</script>

<template>
  <el-container class="layout">
    <el-header class="header">
      <span class="title">织网 WebWeaver</span>
      <span class="user-info">用户：{{ auth.user?.username }}（{{ auth.user?.role }}）</span>
      <el-button link @click="onLogout">退出登录</el-button>
    </el-header>
    <el-main>
      <el-tabs v-model="activeTab">
        <el-tab-pane label="设备" name="devices">
          <el-card>
            <template #header>
              <div class="toolbar">
                <el-button type="primary" @click="onCreateRoot">
                  新增根分组
                </el-button>
                <el-button @click="store.load()">刷新</el-button>
                <el-button type="success" @click="onRecheckAll">立即巡检全部</el-button>
                <el-radio-group v-model="viewMode" size="small">
                  <el-radio-button value="tree">树形</el-radio-button>
                  <el-radio-button value="table">表格</el-radio-button>
                </el-radio-group>
                <div v-if="isAdmin" class="interval-setting">
                  <el-input-number
                    v-model="settings.pollIntervalMinutes"
                    :min="1"
                    :max="1440"
                    size="small"
                  />
                  <el-button size="small" @click="onSaveInterval">保存间隔</el-button>
                </div>
                <div v-if="isAdmin" class="ping-setting">
                  <el-input-number
                    v-model="settings.pingCount"
                    :min="1"
                    :max="10"
                    size="small"
                  />
                  <el-input-number
                    v-model="settings.pingPacketSize"
                    :min="32"
                    :max="10000"
                    size="small"
                  />
                  <el-button size="small" @click="onSavePingParams">保存巡检参数</el-button>
                </div>
                <div class="stats">
                  <el-tag type="success">在线 {{ store.stats.online }}</el-tag>
                  <el-tag type="warning">警告 {{ store.stats.warning }}</el-tag>
                  <el-tag type="danger">离线 {{ store.stats.offline }}</el-tag>
                  <el-tag type="info">未知 {{ store.stats.unknown }}</el-tag>
                </div>
                <div v-if="isAdmin" class="type-manage">
                  <el-button size="small" @click="typesExpanded = !typesExpanded">
                    设备类型{{ typesExpanded ? ' ▴' : ' ▾' }}
                  </el-button>
                  <el-collapse-transition>
                    <div v-if="typesExpanded" class="type-content">
                      <span>设备类型：</span>
                      <el-tag
                        v-for="t in settings.builtinTypes"
                        :key="t"
                        size="small"
                        class="type-tag"
                      >
                        {{ typeLabel(t) }}（内置）
                      </el-tag>
                      <el-tag
                        v-for="t in settings.customTypes"
                        :key="t"
                        size="small"
                        closable
                        @close="onRemoveCustomType(t)"
                        class="type-tag"
                      >
                        {{ t }}
                      </el-tag>
                      <el-input
                        v-model="newTypeName"
                        placeholder="自定义类型名"
                        size="small"
                        class="type-input"
                      />
                      <el-button size="small" type="primary" @click="onAddCustomType">添加</el-button>
                    </div>
                  </el-collapse-transition>
                </div>
              </div>
            </template>
            <div v-if="viewMode === 'tree'" class="tree-scroll">
              <el-tree
                :data="store.tree"
                :props="{ label: 'name', children: 'children' }"
                node-key="id"
                :default-expanded-keys="expandedKeys"
                :auto-expand-parent="false"
                :expand-on-click-node="false"
                @node-expand="onNodeExpand"
                @node-collapse="onNodeCollapse"
              >
                <template #default="{ data }">
                  <DeviceTree
                    :node="data"
                    @open-history="historyDevice = $event"
                    @open-detail="detailDevice = $event"
                    @open-snmp="snmpDevice = $event; snmpModalVisible = true"
                  />
                </template>
              </el-tree>
            </div>
            <DeviceTable v-else :on-edit="openDeviceEdit" />
          </el-card>
        </el-tab-pane>
        <el-tab-pane lazy label="拓扑图" name="topology">
          <el-card><TopologyView @back-home="activeTab = 'devices'" /></el-card>
        </el-tab-pane>
        <el-tab-pane lazy label="IP-MAC 台账" name="assets">
          <el-card>
            <AssetsPanel />
          </el-card>
        </el-tab-pane>
        <el-tab-pane label="外网" name="external">
          <el-card>
            <template #header>
              <div class="toolbar">
                <el-button v-if="isAdmin" type="primary" @click="openCreateTarget">
                  新增外网目标
                </el-button>
                <el-button @click="external.load()">刷新</el-button>
                <el-button type="success" @click="onExternalCheckAll">立即检测</el-button>
              </div>
            </template>
            <table class="external-table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>IP</th>
                  <th>IP 状态</th>
                  <th>IP 延时</th>
                  <th>域名</th>
                  <th>域名状态</th>
                  <th>域名延时</th>
                  <th v-if="isAdmin">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="t in external.targets" :key="t.id">
                  <td>{{ t.name }}</td>
                  <td>{{ t.ip_address || '-' }}</td>
                  <td>{{ t.ip_address ? t.ip_status : '-' }}</td>
                  <td>{{ t.ip_latency_ms != null ? t.ip_latency_ms + ' ms' : '-' }}</td>
                  <td>{{ t.domain || '-' }}</td>
                  <td>{{ t.domain ? t.domain_status : '-' }}</td>
                  <td>{{ t.domain_latency_ms != null ? t.domain_latency_ms + ' ms' : '-' }}</td>
                  <td v-if="isAdmin">
                    <el-button size="small" @click="openEditTarget(t)">编辑</el-button>
                    <el-button size="small" type="danger" @click="onDeleteTarget(t)">删除</el-button>
                  </td>
                </tr>
              </tbody>
            </table>
          </el-card>
        </el-tab-pane>
        <el-tab-pane v-if="isAdmin" label="用户管理" name="users">
          <UsersPanel />
        </el-tab-pane>
        <el-tab-pane v-if="isAdmin" label="备份与恢复" name="backup">
          <BackupPanel />
        </el-tab-pane>
        <el-tab-pane v-if="isAdmin" label="系统更新" name="update">
          <UpdatePanel />
        </el-tab-pane>
      </el-tabs>

      <DeviceHistory
        v-if="historyDevice"
        :device="historyDevice"
        @close="historyDevice = null"
      />

      <DeviceDetail
        v-if="detailDevice"
        :device="detailDevice"
        @close="detailDevice = null"
        @updated="onDetailUpdated"
      />

      <SwitchPortsModal
        v-model="snmpModalVisible"
        :device="snmpDevice"
      />

      <el-dialog v-model="targetDialogVisible" :title="targetEditing ? '编辑外网目标' : '新增外网目标'">
        <el-form label-width="80px">
          <el-form-item label="名称">
            <el-input v-model="targetForm.name" />
          </el-form-item>
          <el-form-item label="IP 地址">
            <el-input v-model="targetForm.ip_address" placeholder="可选" />
          </el-form-item>
          <el-form-item label="域名">
            <el-input v-model="targetForm.domain" placeholder="可选" />
          </el-form-item>
          <el-form-item label="端口">
            <el-input-number v-model="targetForm.port" :min="1" :max="65535" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="targetDialogVisible = false">取消</el-button>
          <el-button type="primary" @click="onSaveTarget">保存</el-button>
        </template>
      </el-dialog>

      <el-dialog v-model="deviceDialogVisible" title="编辑设备" width="460px">
        <el-form label-width="90px">
          <el-form-item label="名称">
            <el-input v-model="deviceForm.name" />
          </el-form-item>
          <el-form-item label="类型">
            <el-select v-model="deviceForm.type" style="width: 100%">
              <el-option
                v-for="opt in typeOptions"
                :key="opt.value"
                :label="opt.label"
                :value="opt.value"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="IP 地址">
            <el-input v-model="deviceForm.ip_address" placeholder="留空表示纯分组节点" />
          </el-form-item>
          <el-form-item label="MAC 地址">
            <el-input v-model="deviceForm.mac_address" placeholder="如：AA:BB:CC:DD:EE:FF（可选）" />
          </el-form-item>
          <el-form-item label="TCP 端口">
            <el-input-number v-model="deviceForm.port" :min="1" :max="65535" placeholder="可选" />
          </el-form-item>
          <el-form-item label="位置">
            <el-input v-model="deviceForm.location" placeholder="如：机房A/机架1（可选）" />
          </el-form-item>
          <el-form-item v-if="deviceForm.type === 'switch' || deviceForm.type === 'unmanaged_switch' || deviceForm.type === 'router'" label="端口总数">
            <el-input-number v-model="deviceForm.port_count" :min="1" :max="48" />
          </el-form-item>
          <el-form-item v-if="deviceForm.type === 'switch' || deviceForm.type === 'unmanaged_switch' || deviceForm.type === 'router'" label="上联端口">
            <el-input-number v-model="deviceForm.uplink_port" :min="1" :max="48" />
          </el-form-item>
          <el-form-item v-if="deviceForm.type === 'switch' || deviceForm.type === 'router'" label="SNMP 功能">
            <el-switch v-model="deviceForm.snmp_enabled" active-text="启用" inactive-text="停用" />
          </el-form-item>
          <template v-if="(deviceForm.type === 'switch' || deviceForm.type === 'router') && deviceForm.snmp_enabled">
            <el-form-item label="SNMP 团体字">
              <el-input v-model="deviceForm.snmp_community" placeholder="默认 public" />
            </el-form-item>
            <el-form-item label="SNMP 端口">
              <el-input-number v-model="deviceForm.snmp_port" :min="1" :max="65535" placeholder="默认 161" />
            </el-form-item>
            <el-form-item label="SNMP 版本">
              <el-select v-model="deviceForm.snmp_version" style="width: 100%">
                <el-option label="v2c" value="v2c" />
                <el-option label="v1" value="v1" />
              </el-select>
            </el-form-item>
          </template>
          <el-form-item v-if="deviceForm.type === 'switch' || deviceForm.type === 'unmanaged_switch' || deviceForm.type === 'router'" label="端口绑定">
            <el-button size="small" @click="openPortDialog">配置端口绑定</el-button>
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="deviceDialogVisible = false">取消</el-button>
          <el-button type="primary" :loading="deviceSubmitting" @click="onSaveDevice">保存</el-button>
        </template>
      </el-dialog>

      <PortBindingDialog
        v-model="portDialogVisible"
        :port-count="deviceForm.port_count || 0"
        :bindings="deviceForm.port_bindings"
        :child-devices="portChildDevices"
        :parent-devices="portParentDevices"
        :parent-device="portParentDevice"
        @save="onPortBindingsSave"
      />
    </el-main>
  </el-container>
</template>

<style scoped>
.layout {
  height: 100vh;
}
.header {
  display: flex;
  align-items: center;
  gap: 16px;
  background: #fff;
  border-bottom: 1px solid #eee;
}
.title {
  font-weight: 600;
  font-size: 18px;
}
.user-info {
  margin-left: auto;
  color: #606266;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.stats {
  margin-left: auto;
  display: flex;
  gap: 8px;
}
.type-manage {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.type-tag {
  margin-right: 4px;
}
.type-input {
  width: 140px;
}
.tree-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  -webkit-overflow-scrolling: touch;
}
.tree-scroll :deep(.el-tree) {
  min-width: max-content;
}
.interval-setting {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ping-setting {
  display: flex;
  align-items: center;
  gap: 8px;
}
.type-content {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  width: 100%;
}
.external-table {
  width: 100%;
  border-collapse: collapse;
}
.external-table th,
.external-table td {
  padding: 8px 12px;
  border-bottom: 1px solid #eee;
  text-align: left;
}
.external-table th {
  color: #606266;
  font-weight: 600;
}

/* ── tree connector lines ── */
/* vertical line: from parent down through children */
:deep(.el-tree-node__children::before) {
  content: '';
  position: absolute;
  left: 19px;
  top: 22px;
  bottom: 12px;
  width: 1px;
  background: #dcdfe6;
  z-index: 0;
}
/* horizontal branch: from vertical line rightward to node */
:deep(.el-tree-node__content::before) {
  content: '';
  position: absolute;
  left: 19px;
  width: 14px;
  top: 50%;
  height: 1px;
  background: #dcdfe6;
  z-index: 0;
  transform: translateY(-0.5px);
}

/* status colors — online */
:deep(.el-tree-node:has(.node.online) > .el-tree-node__children::before) {
  background: #67c23a;
}
:deep(.el-tree-node:has(.node.online) > .el-tree-node__children .el-tree-node__content::before) {
  background: #67c23a;
}

/* status colors — offline */
:deep(.el-tree-node:has(.node.offline) > .el-tree-node__children::before) {
  background: #f56c6c;
}
:deep(.el-tree-node:has(.node.offline) > .el-tree-node__children .el-tree-node__content::before) {
  background: #f56c6c;
}

/* status colors — warning */
:deep(.el-tree-node:has(.node.warning) > .el-tree-node__children::before) {
  background: #e6a23c;
}
:deep(.el-tree-node:has(.node.warning) > .el-tree-node__children .el-tree-node__content::before) {
  background: #e6a23c;
}

/* status colors — unknown */
:deep(.el-tree-node:has(.node.unknown) > .el-tree-node__children::before) {
  background: #dcdfe6;
}
:deep(.el-tree-node:has(.node.unknown) > .el-tree-node__children .el-tree-node__content::before) {
  background: #dcdfe6;
}
</style>
