/**
 * Linux 无障碍树（AT-SPI）客户端。
 *
 * Windows 版通过 UI Automation（xAccessable.dll）读取 QQ 界面；Linux 上没有
 * UI Automation，对应的系统接口是 AT-SPI（辅助技术服务总线）。QQ Linux 是
 * Chromium/Qt 内核，打开无障碍时会把 DOM 暴露到 AT-SPI，且类名与 Windows
 * QQNT 相同（recent-contact-item、ml-item、profile-nickname__text 等），
 * 因此这里直接实现 AT-SPI 版本的“树访问层”，供 accessibility.ts 使用。
 *
 * 说明：
 *   · 只需要 `dbus-next`（已有依赖），不依赖 pyatspi/at-spi2-core 的绑定；
 *   · AT-SPI 的 `Name` 属性 / `Component.GetExtents` 坐标已经过验证，与 X11
 *     根坐标一致（QQ 是 XWayland 客户端时正好等于 XTEST 使用的坐标）；
 *   · 节点按需延迟读取并缓存，避免一次抓整棵树时发出过多 D-Bus 调用。
 */

import dbus from 'dbus-next'

export interface AccessibleRef {
  sender: string
  path: string
}

export interface AccessibleRect {
  x: number
  y: number
  width: number
  height: number
}

/** 只声明本模块用到的接口，避免依赖对方自报的 introspection 结果。 */
const ATSPI_XML = `<?xml version="1.0" encoding="UTF-8"?>
<node>
  <interface name="org.a11y.atspi.Accessible">
    <method name="GetChildAtIndex"><arg type="i" direction="in"/><arg type="(so)" direction="out"/></method>
    <method name="GetChildren"><arg type="a(so)" direction="out"/></method>
    <method name="GetIndexInParent"><arg type="i" direction="out"/></method>
    <method name="GetRelationSet"><arg type="a(ua(so))" direction="out"/></method>
    <method name="GetRole"><arg type="u" direction="out"/></method>
    <method name="GetRoleName"><arg type="s" direction="out"/></method>
    <method name="GetLocalizedRoleName"><arg type="s" direction="out"/></method>
    <method name="GetState"><arg type="au" direction="out"/></method>
    <method name="GetAttributes"><arg type="a{ss}" direction="out"/></method>
    <method name="GetApplication"><arg type="(so)" direction="out"/></method>
    <method name="GetInterfaces"><arg type="as" direction="out"/></method>
    <property name="Name" type="s" access="read"/>
    <property name="Description" type="s" access="read"/>
    <property name="Parent" type="(so)" access="read"/>
    <property name="ChildCount" type="i" access="read"/>
    <property name="AccessibleId" type="s" access="read"/>
  </interface>
  <interface name="org.freedesktop.DBus.Properties">
    <method name="Get"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="out"/></method>
  </interface>
  <interface name="org.a11y.atspi.Component">
    <method name="GetAccessibleAtPoint"><arg type="i" direction="in"/><arg type="i" direction="in"/><arg type="u" direction="in"/><arg type="b" direction="out"/><arg type="(so)" direction="out"/></method>
    <method name="GetExtents"><arg type="u" direction="in"/><arg type="(iiii)" direction="out"/></method>
    <method name="GetPosition"><arg type="u" direction="in"/><arg type="i" direction="out"/><arg type="i" direction="out"/></method>
    <method name="GetSize"><arg type="i" direction="out"/><arg type="i" direction="out"/></method>
    <method name="ScrollTo"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
    <method name="GrabFocus"><arg type="b" direction="out"/></method>
  </interface>
  <interface name="org.a11y.atspi.Action">
    <method name="GetActions"><arg type="a(sss)" direction="out"/></method>
    <method name="DoAction"><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
    <method name="GetName"><arg type="i" direction="in"/><arg type="s" direction="out"/></method>
    <method name="GetDescription"><arg type="i" direction="in"/><arg type="s" direction="out"/></method>
    <property name="NActions" type="i" access="read"/>
  </interface>
  <interface name="org.a11y.atspi.Text">
    <method name="GetText"><arg type="i" direction="in"/><arg type="i" direction="in"/><arg type="s" direction="out"/></method>
    <method name="GetCharacterCount"><arg type="i" direction="out"/></method>
  </interface>
</node>`

/** AT-SPI 状态位（org.a11y.atspi.Accessible.GetState 的位图）。 */
const STATE_SHOWING = 25
const STATE_VISIBLE = 30
const STATE_ENABLED = 8

function stateHas(words: number[], state: number): boolean {
  const word = words[Math.floor(state / 32)] ?? 0
  return ((word >>> (state % 32)) & 1) === 1
}

function asRef(value: unknown): AccessibleRef | null {
  if (!Array.isArray(value) || value.length < 2) return null
  const sender = value[0]
  const path = value[1]
  if (typeof sender !== 'string' || typeof path !== 'string') return null
  return { sender, path }
}

let sessionBus: any = null
let a11yBus: any = null
let qqSender: { sender: string; resolvedAt: number } | null = null
let resolving: Promise<string | null> | null = null

function resetConnections(): void {
  try { a11yBus?.disconnect() } catch { /* ignore */ }
  try { sessionBus?.disconnect() } catch { /* ignore */ }
  sessionBus = null
  a11yBus = null
  qqSender = null
  resolving = null
}

/** 测试/退出时断开 AT-SPI 连接。 */
export function closeAtSpi(): void {
  resetConnections()
}

async function getBuses(): Promise<{ session: any; a11y: any }> {
  if (sessionBus === null || a11yBus === null) {
    const session = dbus.sessionBus()
    const busObject = await session.getProxyObject('org.a11y.Bus', '/org/a11y/bus')
    const address = await busObject.getInterface('org.a11y.Bus').GetAddress()
    if (typeof address !== 'string' || address === '') throw new Error('AT-SPI 总线地址为空')
    a11yBus = dbus.sessionBus({ busAddress: address })
    sessionBus = session
  }
  return { session: sessionBus, a11y: a11yBus }
}

async function probeApplicationName(a11y: any, name: string): Promise<string | null> {
  try {
    const object = await a11y.getProxyObject(name, '/org/a11y/atspi/accessible/root', ATSPI_XML)
    const value = await object.getInterface('org.freedesktop.DBus.Properties')
      .Get('org.a11y.atspi.Accessible', 'Name')
    return typeof value?.value === 'string' ? value.value : null
  } catch {
    return null
  }
}

/**
 * 在辅助技术总线上找到 QQ 应用。AT-SPI 里每个应用登在唯一总线名上，
 * 根节点 `/org/a11y/atspi/accessible/root` 的 Name 就是应用名（`qq`）。
 */
async function resolveQqSender(a11y: any): Promise<string | null> {
  const busObject = await a11y.getProxyObject('org.freedesktop.DBus', '/org/freedesktop/DBus')
  const names: string[] = await busObject.getInterface('org.freedesktop.DBus').ListNames()
  for (const name of names) {
    if (name.startsWith('org.freedesktop.DBus') || name.startsWith('org.a11y')) continue
    const appName = await probeApplicationName(a11y, name)
    if (appName !== null && appName.toLowerCase() === 'qq') return name
  }
  return null
}

/**
 * 打开 QQ 的 AT-SPI 根节点。找不到 QQ（未运行或未打开无障碍）时抛错。
 * 应用总线名会缓存几秒；QQ 重启后总线名会变，过期后重新解析。
 */
export async function openQqTree(): Promise<AtSpiTree> {
  const { a11y } = await getBuses()
  const now = Date.now()
  if (qqSender !== null && now - qqSender.resolvedAt > 3000) qqSender = null
  if (qqSender === null) {
    if (resolving === null) {
      resolving = resolveQqSender(a11y)
        .then((sender) => {
          if (sender !== null) qqSender = { sender, resolvedAt: Date.now() }
          return sender
        })
        .finally(() => { resolving = null })
        .catch(() => null)
    }
    const sender = await resolving
    if (sender === null) throw new Error('AT-SPI 里没有找到 QQ 应用（QQ 未运行或未启用无障碍）')
  }
  return new AtSpiTree(a11y, {
    sender: qqSender!.sender,
    path: '/org/a11y/atspi/accessible/root'
  })
}

function cacheKey(ref: AccessibleRef): string {
  return `${ref.sender}${ref.path}`
}

/** 对 QQ 无障碍树的一次快照式访问；节点数据按需读取并缓存。 */
export class AtSpiTree {
  readonly root: AccessibleRef
  private readonly proxies = new Map<string, Promise<any>>()
  private readonly childrenCache = new Map<string, Promise<AccessibleRef[]>>()
  private readonly attributesCache = new Map<string, Promise<Record<string, string>>>()
  private readonly nameCache = new Map<string, Promise<string>>()
  private readonly roleCache = new Map<string, Promise<string>>()
  private readonly boundsCache = new Map<string, Promise<AccessibleRect | null>>()
  private readonly stateCache = new Map<string, Promise<number[]>>()
  private readonly actionNameCache = new Map<string, Promise<string[]>>()
  private readonly accessibleIdCache = new Map<string, Promise<string>>()

  constructor(private readonly bus: any, root: AccessibleRef) {
    this.root = root
  }

  private proxy(ref: AccessibleRef): Promise<any> {
    const key = cacheKey(ref)
    const existing = this.proxies.get(key)
    if (existing !== undefined) return existing
    const promise: Promise<any> = this.bus.getProxyObject(ref.sender, ref.path, ATSPI_XML)
    this.proxies.set(key, promise)
    promise.catch(() => this.proxies.delete(key))
    return promise
  }

  async getChildren(ref: AccessibleRef): Promise<AccessibleRef[]> {
    const key = cacheKey(ref)
    let cached = this.childrenCache.get(key)
    if (cached === undefined) {
      cached = (async () => {
        try {
          const object = await this.proxy(ref)
          const children: unknown = await object.getInterface('org.a11y.atspi.Accessible').GetChildren()
          if (!Array.isArray(children)) return []
          return children.map(asRef).filter((item): item is AccessibleRef => item !== null)
        } catch {
          return []
        }
      })()
      this.childrenCache.set(key, cached)
    }
    return cached
  }

  async getAttributes(ref: AccessibleRef): Promise<Record<string, string>> {
    const key = cacheKey(ref)
    let cached = this.attributesCache.get(key)
    if (cached === undefined) {
      cached = (async () => {
        try {
          const object = await this.proxy(ref)
          const attributes: unknown = await object.getInterface('org.a11y.atspi.Accessible').GetAttributes()
          return attributes !== null && typeof attributes === 'object' ? attributes as Record<string, string> : {}
        } catch {
          return {}
        }
      })()
      this.attributesCache.set(key, cached)
    }
    return cached
  }

  /** class 属性按空白拆成 token（与 Windows 的 HasClassToken 一致）。 */
  async getClassTokens(ref: AccessibleRef): Promise<string[]> {
    const attributes = await this.getAttributes(ref)
    const value = attributes.class
    return typeof value === 'string' ? value.split(/\s+/).filter((token) => token !== '') : []
  }

  async hasClassToken(ref: AccessibleRef, token: string): Promise<boolean> {
    return (await this.getClassTokens(ref)).includes(token)
  }

  private async getProperty(ref: AccessibleRef, iface: string, property: string): Promise<unknown> {
    try {
      const object = await this.proxy(ref)
      const value = await object.getInterface('org.freedesktop.DBus.Properties').Get(iface, property)
      return value?.value
    } catch {
      return undefined
    }
  }

  async getName(ref: AccessibleRef): Promise<string> {
    const key = cacheKey(ref)
    let cached = this.nameCache.get(key)
    if (cached === undefined) {
      cached = this.getProperty(ref, 'org.a11y.atspi.Accessible', 'Name')
        .then((value) => typeof value === 'string' ? value : '')
      this.nameCache.set(key, cached)
    }
    return cached
  }

  async getRole(ref: AccessibleRef): Promise<string> {
    const key = cacheKey(ref)
    let cached = this.roleCache.get(key)
    if (cached === undefined) {
      cached = (async () => {
        try {
          const object = await this.proxy(ref)
          const role = await object.getInterface('org.a11y.atspi.Accessible').GetRoleName()
          return typeof role === 'string' ? role : 'invalid'
        } catch {
          return 'invalid'
        }
      })()
      this.roleCache.set(key, cached)
    }
    return cached
  }

  /** 屏幕坐标矩形（X / XWayland 根坐标）；读取不到时返回 null。 */
  async getBounds(ref: AccessibleRef): Promise<AccessibleRect | null> {
    const key = cacheKey(ref)
    let cached = this.boundsCache.get(key)
    if (cached === undefined) {
      cached = (async () => {
        try {
          const object = await this.proxy(ref)
          const extents = await object.getInterface('org.a11y.atspi.Component').GetExtents(0)
          if (!Array.isArray(extents) || extents.length < 4) return null
          const [x, y, width, height] = extents.map((value: unknown) => Number(value))
          if (![x, y, width, height].every((value) => Number.isFinite(value))) return null
          return { x, y, width, height }
        } catch {
          return null
        }
      })()
      this.boundsCache.set(key, cached)
    }
    return cached
  }

  async getStates(ref: AccessibleRef): Promise<number[]> {
    const key = cacheKey(ref)
    let cached = this.stateCache.get(key)
    if (cached === undefined) {
      cached = (async () => {
        try {
          const object = await this.proxy(ref)
          const states: unknown = await object.getInterface('org.a11y.atspi.Accessible').GetState()
          return Array.isArray(states) ? states.map((value: unknown) => Number(value) >>> 0) : []
        } catch {
          return []
        }
      })()
      this.stateCache.set(key, cached)
    }
    return cached
  }

  /** 是否处于“显示中”（AT-SPI states 的 showing + visible）。 */
  async isShowing(ref: AccessibleRef): Promise<boolean> {
    const states = await this.getStates(ref)
    return stateHas(states, STATE_SHOWING) && stateHas(states, STATE_VISIBLE)
  }

  async isOffscreen(ref: AccessibleRef): Promise<boolean> {
    return !(await this.isShowing(ref))
  }

  async isEnabled(ref: AccessibleRef): Promise<boolean> {
    return stateHas(await this.getStates(ref), STATE_ENABLED)
  }

  /** Component.ScrollTo(7=ANYWHERE)：把元素滚进可见区域；不支持时返回 false。 */
  async scrollTo(ref: AccessibleRef, type = 7): Promise<boolean> {
    try {
      const object = await this.proxy(ref)
      const result = await object.getInterface('org.a11y.atspi.Component').ScrollTo(type)
      return result === true || result === 1
    } catch {
      return false
    }
  }

  async getAccessibleId(ref: AccessibleRef): Promise<string> {
    const key = cacheKey(ref)
    let cached = this.accessibleIdCache.get(key)
    if (cached === undefined) {
      cached = this.getProperty(ref, 'org.a11y.atspi.Accessible', 'AccessibleId')
        .then((value) => typeof value === 'string' ? value : '')
      this.accessibleIdCache.set(key, cached)
    }
    return cached
  }

  async getActionNames(ref: AccessibleRef): Promise<string[]> {
    const key = cacheKey(ref)
    let cached = this.actionNameCache.get(key)
    if (cached === undefined) {
      cached = (async () => {
        try {
          const object = await this.proxy(ref)
          const count = Number(await this.getProperty(ref, 'org.a11y.atspi.Action', 'NActions'))
          if (!Number.isFinite(count) || count <= 0) return []
          const action = object.getInterface('org.a11y.atspi.Action')
          const names: string[] = []
          for (let index = 0; index < count; index += 1) {
            try {
              const name = await action.GetName(index)
              names.push(typeof name === 'string' ? name : '')
            } catch {
              names.push('')
            }
          }
          return names
        } catch {
          return []
        }
      })()
      this.actionNameCache.set(key, cached)
    }
    return cached
  }

  /** 执行指定的动作；返回是否成功。 */
  async doAction(ref: AccessibleRef, index: number): Promise<boolean> {
    try {
      const object = await this.proxy(ref)
      const result = await object.getInterface('org.a11y.atspi.Action').DoAction(index)
      return result === true || result === 1
    } catch {
      return false
    }
  }

  /** 在可用动作里找一个执行（默认优先 click，其次 press）。 */
  async invokeAction(ref: AccessibleRef, preferred: string[] = ['click', 'press']): Promise<boolean> {
    const names = await this.getActionNames(ref)
    for (const wanted of preferred) {
      const index = names.findIndex((name) => name.toLowerCase() === wanted.toLowerCase())
      if (index !== -1) return this.doAction(ref, index)
    }
    return false
  }

  async getText(ref: AccessibleRef): Promise<string> {
    try {
      const object = await this.proxy(ref)
      const text = await object.getInterface('org.a11y.atspi.Text').GetText(0, -1)
      return typeof text === 'string' ? text : ''
    } catch {
      return ''
    }
  }
}
