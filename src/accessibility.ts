/**
 * QQ 无障碍语义层（Linux AT-SPI 版）。
 *
 * 对齐 Windows 版 `qqpilot5/src/accessibility.rs`：同样按 class token 在树里
 * 找会话列表、未读角标、复制按钮、消息列表和自身昵称等，只把底层从
 * UI Automation 换成 AT-SPI。
 *
 * 对应关系（Windows UIA -> Linux AT-SPI）：
 *   · `class` 属性（GetClassName）      -> Accessible.GetAttributes() 的 `class`
 *   · ControlType::Text                 -> role 为 static/label/text 的节点
 *   · IsOffscreen()                     -> 没有 showing/visible 状态
 *   · InvokePattern                     -> Action 接口 DoAction（click/press）
 *   · ScrollItemPattern                 -> 本实现不做滚动，只处理树里已有会话
 *   · 屏幕坐标（BoundingRectangle）      -> Component.GetExtents(0)（已验证等于 X 坐标）
 */

import { clickAt } from './input.js'
import { sleep } from './util.js'
import type { ChatContent } from './chat.js'
import { openQqTree, type AccessibleRect, type AccessibleRef, type AtSpiTree } from './at-spi.js'

export interface TreeMessage {
  id: string
  sender: string
  text: string
  time: string
  ownByMyself: boolean
  offscreen: boolean
}

export interface Chat {
  name: string
  x: number
  y: number
  width: number
  height: number
  offscreen: boolean
  /** 0 无未读；-1 有未读（圆点/无法解析数量）；正数为数字角标。 */
  unreadCount: number
}

export interface CurrentChat {
  name: string
  memberCount: number | null
}

const MAX_NODES = 200_000
const MAX_DEPTH = 4096

/**
 * 有容量上限的简单 FIFO 映射（对齐上游 `FIFOMap`），用于长期运行期间的缓存。
 * 更新已有键不改变插入顺序；插入新键且已满时淘汰最早插入的键。
 */
export class FifoMap<K, V> {
  private readonly map = new Map<K, V>()
  private readonly capacity: number

  constructor(capacity: number) {
    this.capacity = Math.max(0, Math.floor(capacity))
  }

  get size(): number {
    return this.map.size
  }

  get(key: K): V | undefined {
    return this.map.get(key)
  }

  has(key: K): boolean {
    return this.map.has(key)
  }

  set(key: K, value: V): void {
    if (this.capacity === 0) return
    if (this.map.has(key)) {
      // Map.set 对已有键不会改变插入顺序，正好符合 FIFO 语义。
      this.map.set(key, value)
      return
    }
    if (this.map.size >= this.capacity) {
      const oldest = this.map.keys().next()
      if (!oldest.done) this.map.delete(oldest.value)
    }
    this.map.set(key, value)
  }

  clear(): void {
    this.map.clear()
  }
}

function isTextRole(role: string): boolean {
  return role === 'static' || role === 'label' || role === 'text'
}

async function childrenOf(tree: AtSpiTree, ref: AccessibleRef): Promise<AccessibleRef[]> {
  return tree.getChildren(ref)
}

async function findFirstByClassToken(tree: AtSpiTree, root: AccessibleRef, token: string): Promise<AccessibleRef | null> {
  const stack: Array<{ ref: AccessibleRef; depth: number }> = [{ ref: root, depth: 0 }]
  let visited = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (visited >= MAX_NODES || current.depth > MAX_DEPTH) break
    visited += 1
    if (await tree.hasClassToken(current.ref, token)) return current.ref
    if (current.depth < MAX_DEPTH) {
      const children = await childrenOf(tree, current.ref)
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push({ ref: children[index]!, depth: current.depth + 1 })
      }
    }
  }
  return null
}

async function collectByClassToken(tree: AtSpiTree, root: AccessibleRef, token: string): Promise<AccessibleRef[]> {
  const found: AccessibleRef[] = []
  const stack: Array<{ ref: AccessibleRef; depth: number }> = [{ ref: root, depth: 0 }]
  let visited = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (visited >= MAX_NODES || current.depth > MAX_DEPTH) break
    visited += 1
    if (await tree.hasClassToken(current.ref, token)) found.push(current.ref)
    if (current.depth < MAX_DEPTH) {
      const children = await childrenOf(tree, current.ref)
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push({ ref: children[index]!, depth: current.depth + 1 })
      }
    }
  }
  // 压栈时反转了子节点顺序，所以到这里的顺序是文档顺序（与上游一致）。
  return found
}

async function firstNonEmptyText(tree: AtSpiTree, root: AccessibleRef): Promise<string | null> {
  const stack: Array<{ ref: AccessibleRef; depth: number }> = [{ ref: root, depth: 0 }]
  let visited = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (visited >= MAX_NODES || current.depth > MAX_DEPTH) break
    visited += 1
    if (isTextRole(await tree.getRole(current.ref))) {
      const name = await tree.getName(current.ref)
      if (name !== '') return name
    }
    if (current.depth < MAX_DEPTH) {
      const children = await childrenOf(tree, current.ref)
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push({ ref: children[index]!, depth: current.depth + 1 })
      }
    }
  }
  return null
}

async function collectTexts(tree: AtSpiTree, root: AccessibleRef): Promise<string[]> {
  const parts: string[] = []
  const stack: Array<{ ref: AccessibleRef; depth: number }> = [{ ref: root, depth: 0 }]
  let visited = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (visited >= MAX_NODES || current.depth > MAX_DEPTH) break
    visited += 1
    if (isTextRole(await tree.getRole(current.ref))) {
      const name = await tree.getName(current.ref)
      if (name !== '') parts.push(name)
      continue
    }
    if (current.depth < MAX_DEPTH) {
      const children = await childrenOf(tree, current.ref)
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push({ ref: children[index]!, depth: current.depth + 1 })
      }
    }
  }
  return parts
}

/** 取开头的十进制数字（"99+" -> 99）。 */
export function parseUnreadDisplayValue(text: string): number | null {
  const match = /^\s*(\d+)/.exec(text)
  if (match === null) return null
  const value = Number.parseInt(match[1]!, 10)
  return Number.isFinite(value) ? Math.min(value, Number.MAX_SAFE_INTEGER) : null
}

async function chatTitle(tree: AtSpiTree, item: AccessibleRef): Promise<string | null> {
  const info = await findFirstByClassToken(tree, item, 'item__info')
  if (info === null) return null
  for (const child of await childrenOf(tree, info)) {
    if (!isTextRole(await tree.getRole(child))) continue
    const name = await tree.getName(child)
    if (name !== '') return name
  }
  return null
}

async function unreadCount(tree: AtSpiTree, item: AccessibleRef): Promise<number> {
  const badge = await findFirstByClassToken(tree, item, 'q-badge-num')
  if (badge !== null) {
    const text = await firstNonEmptyText(tree, badge)
    if (text === null) return -1
    return parseUnreadDisplayValue(text) ?? -1
  }
  if (await findFirstByClassToken(tree, item, 'q-badge-dot') !== null) return -1
  return 0
}

async function hasAtMe(tree: AtSpiTree, item: AccessibleRef): Promise<boolean> {
  const texts = await collectAllTextNames(tree, item)
  return texts.some((text) => text.includes('有人@我') || text.includes('@我'))
}

/** 收集子树里所有 Text 节点的名字（不要求 class）。 */
async function collectAllTextNames(tree: AtSpiTree, root: AccessibleRef): Promise<string[]> {
  const names: string[] = []
  const stack: Array<{ ref: AccessibleRef; depth: number }> = [{ ref: root, depth: 0 }]
  let visited = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (visited >= MAX_NODES || current.depth > MAX_DEPTH) break
    visited += 1
    if (isTextRole(await tree.getRole(current.ref))) {
      const name = await tree.getName(current.ref)
      if (name !== '') names.push(name)
      continue
    }
    if (current.depth < MAX_DEPTH) {
      const children = await childrenOf(tree, current.ref)
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push({ ref: children[index]!, depth: current.depth + 1 })
      }
    }
  }
  return names
}

function rectFrom(bounds: AccessibleRect | null): { left: number; top: number; right: number; bottom: number } | null {
  if (bounds === null) return null
  return {
    left: bounds.x,
    top: bounds.y,
    right: bounds.x + bounds.width,
    bottom: bounds.y + bounds.height
  }
}

/** 读取会话列表（含滚动区域外、已在树里实例化的会话）。 */
export async function chats(): Promise<Chat[]> {
  const tree = await openQqTree()
  return chatsWithTree(tree)
}

async function chatsWithTree(tree: AtSpiTree): Promise<Chat[]> {
  const list = await findFirstByClassToken(tree, tree.root, 'recent-contact-list')
  if (list === null) throw new Error('无障碍树里没有找到会话列表（recent-contact-list）')
  const items = await collectByClassToken(tree, list, 'recent-contact-item')
  const result: Chat[] = []
  for (const item of items) {
    const name = await chatTitle(tree, item)
    if (name === null) continue
    const bounds = await tree.getBounds(item)
    if (bounds === null) continue
    result.push({
      name,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      offscreen: await tree.isOffscreen(item),
      unreadCount: await unreadCount(tree, item)
    })
  }
  return result
}

/** 找第一条需要处理的未读会话：atDetect 时只挑摘要带“有人@我”的。 */
async function findUnreadItem(tree: AtSpiTree, atDetect: boolean): Promise<{ list: AccessibleRef; item: AccessibleRef } | null> {
  const list = await findFirstByClassToken(tree, tree.root, 'recent-contact-list')
  if (list === null) throw new Error('无障碍树里没有找到会话列表（recent-contact-list）')
  for (const item of await collectByClassToken(tree, list, 'recent-contact-item')) {
    if (await unreadCount(tree, item) === 0) continue
    if (atDetect && !(await hasAtMe(tree, item))) continue
    return { list, item }
  }
  return null
}

export async function unreadChatPoint(atDetect: boolean): Promise<{ x: number; y: number } | null> {
  const tree = await openQqTree()
  return unreadChatPointWithTree(tree, atDetect)
}

async function unreadChatPointWithTree(tree: AtSpiTree, atDetect: boolean): Promise<{ x: number; y: number } | null> {
  const found = await findUnreadItem(tree, atDetect)
  if (found === null) return null
  const itemRect = rectFrom(await tree.getBounds(found.item))
  const listRect = rectFrom(await tree.getBounds(found.list))
  if (itemRect === null || listRect === null) return null
  const left = Math.max(itemRect.left, listRect.left)
  const top = Math.max(itemRect.top, listRect.top)
  const right = Math.min(itemRect.right, listRect.right)
  const bottom = Math.min(itemRect.bottom, listRect.bottom)
  if (right <= left || bottom <= top) return null
  return { x: Math.trunc((left + right) / 2), y: Math.trunc((top + bottom) / 2) }
}

/** 纯 AT-SPI 触发未读会话的 click 动作；没有符合条件的未读或动作不可用时返回 false。 */
export async function invokeUnreadChat(atDetect: boolean): Promise<boolean> {
  const tree = await openQqTree()
  const found = await findUnreadItem(tree, atDetect)
  if (found === null) return false
  const title = await chatTitle(tree, found.item)
  const invoked = await tree.invokeAction(found.item, ['click', 'press'])
  if (!invoked) return false
  if (title === null || title.trim() === '') return true
  // AT-SPI 的 click 动作有时返回成功但会话没有真正切换；确认标题变了才让调用方
  // 跳过鼠标点击，否则返回 false 让上层退回坐标点击。
  return waitForChatTitle(title, 1500)
}

async function chatItemPoint(tree: AtSpiTree, item: AccessibleRef): Promise<{ x: number; y: number } | null> {
  const info = await findFirstByClassToken(tree, item, 'item__info')
  if (info !== null) {
    for (const child of await childrenOf(tree, info)) {
      if (!isTextRole(await tree.getRole(child))) continue
      const name = await tree.getName(child)
      if (name.trim() === '') continue
      const rect = rectFrom(await tree.getBounds(child))
      if (rect !== null && rect.right > rect.left && rect.bottom > rect.top) {
        return {
          x: Math.trunc((rect.left + rect.right) / 2),
          y: Math.trunc((rect.top + rect.bottom) / 2)
        }
      }
    }
  }
  const rect = rectFrom(await tree.getBounds(item))
  if (rect === null || rect.right <= rect.left || rect.bottom <= rect.top) return null
  return { x: Math.trunc((rect.left + rect.right) / 2), y: Math.trunc((rect.top + rect.bottom) / 2) }
}

async function findChatItemByTitle(tree: AtSpiTree, list: AccessibleRef, title: string): Promise<AccessibleRef | null> {
  for (const item of await collectByClassToken(tree, list, 'recent-contact-item')) {
    const name = await chatTitle(tree, item)
    if (name !== null && name.trim() === title.trim()) return item
  }
  return null
}

async function currentChatWithTree(tree: AtSpiTree): Promise<CurrentChat | null> {
  const title = await findFirstByClassToken(tree, tree.root, 'panel-header__title')
  if (title === null) return null
  const nameElement = await findFirstByClassToken(tree, title, 'chat-header__contact-name')
  if (nameElement === null) return null
  let name = await tree.getName(nameElement)
  if (name.trim() === '') name = (await firstNonEmptyText(tree, nameElement)) ?? ''
  if (name.trim() === '') return null
  let memberCount: number | null = null
  for (const child of await childrenOf(tree, nameElement)) {
    if (!isTextRole(await tree.getRole(child))) continue
    const match = /^\((\d+)\)$/.exec((await tree.getName(child)).trim())
    if (match !== null) {
      memberCount = Number.parseInt(match[1]!, 10)
      break
    }
  }
  return { name, memberCount }
}

export async function selfName(): Promise<string> {
  const tree = await openQqTree()
  return selfNameWithTree(tree)
}

async function selfNameWithTree(tree: AtSpiTree): Promise<string> {
  const card = await findFirstByClassToken(tree, tree.root, 'topbar-profile')
  let container: AccessibleRef | null = null
  if (card !== null) {
    container = await findFirstByClassToken(tree, card, 'profile-nickname__text')
  }
  if (container === null) {
    container = await findFirstByClassToken(tree, tree.root, 'profile-nickname__text')
  }
  if (container === null) throw new Error('无障碍树里没有找到昵称节点（profile-nickname__text）')
  const name = await firstNonEmptyText(tree, container)
  if (name === null) throw new Error('昵称节点里没有非空文本')
  return name
}

export async function currentChat(): Promise<CurrentChat | null> {
  const tree = await openQqTree()
  return currentChatWithTree(tree)
}

async function waitForChatTitle(title: string, timeoutMs: number): Promise<boolean> {
  const wanted = title.trim()
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const chat = await currentChat()
      if (chat !== null && chat.name.trim() === wanted) return true
    } catch {
      // 树暂时读不到就继续重试
    }
    if (Date.now() >= deadline) return false
    await sleep(150)
  }
}

/** 按聊天名称在会话列表里找会话；只查树里已有会话，不滚动列表。 */
export async function openChatByTitle(title: string, directAction: boolean): Promise<boolean> {
  let tree = await openQqTree()
  let list = await findFirstByClassToken(tree, tree.root, 'recent-contact-list')
  if (list === null) throw new Error('无障碍树里没有找到会话列表（recent-contact-list）')
  let item = await findChatItemByTitle(tree, list, title)
  if (item === null) return false
  // 虚拟化列表里已实例化但滚出可见区域的会话：先滚动到可见再操作。
  if (await tree.isOffscreen(item)) {
    await tree.scrollTo(item)
    await sleep(150)
    tree = await openQqTree()
    list = await findFirstByClassToken(tree, tree.root, 'recent-contact-list')
    if (list === null) return false
    item = await findChatItemByTitle(tree, list, title)
    if (item === null) return false
  }

  if (directAction) {
    const invoked = await tree.invokeAction(item, ['click', 'press'])
    if (invoked) {
      if (await waitForChatTitle(title, 1500)) return true
      // 动作返回成功但会话没切过来：重新读树，下面退回坐标点击。
      tree = await openQqTree()
      list = await findFirstByClassToken(tree, tree.root, 'recent-contact-list')
      if (list === null) return false
      item = await findChatItemByTitle(tree, list, title)
      if (item === null) return false
    }
  }

  const point = await chatItemPoint(tree, item)
  if (point === null) return false
  await clickAt(point.x, point.y, 1, 1, 'precise')
  return waitForChatTitle(title, 3000)
}

/** 发送按钮 `.send-msg`：优先 AT-SPI 动作；否则点按钮中心；不可用返回 false。 */
export async function triggerSendButton(directAction: boolean): Promise<boolean> {
  const tree = await openQqTree()
  const button = await findFirstByClassToken(tree, tree.root, 'send-msg')
  if (button === null) return false
  // 输入框为空时按钮是 disabled（enabled 状态不置位）；有文字后才可用。
  if (!(await tree.isEnabled(button))) return false
  if (directAction) {
    const ok = await tree.invokeAction(button, ['press', 'click'])
    if (ok) return true
  }
  const rect = rectFrom(await tree.getBounds(button))
  if (rect === null || rect.right <= rect.left || rect.bottom <= rect.top) return false
  await clickAt(
    Math.trunc((rect.left + rect.right) / 2),
    Math.trunc((rect.top + rect.bottom) / 2),
    1,
    1,
    'precise'
  )
  return true
}

async function findCopyItem(tree: AtSpiTree, ops: AccessibleRef): Promise<AccessibleRef | null> {
  // Windows UIA 里“复制” ListItem 的 Name 就是“复制”；Qt/Chromium 的 AT-SPI
  // 里 ListItem 的 Name 为空，文字在子节点的 static 文本中（“复制”/“Copy”）。
  const isCopyLabel = (label: string): boolean => {
    const trimmed = label.trim()
    return trimmed === '复制' || trimmed.toLowerCase() === 'copy'
  }
  const isListItem = (role: string): boolean => {
    const value = role.toLowerCase()
    return value === 'list item' || value === 'listitem'
  }
  const stack: Array<{ ref: AccessibleRef; depth: number }> = [{ ref: ops, depth: 0 }]
  let visited = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (visited >= MAX_NODES || current.depth > MAX_DEPTH) break
    visited += 1
    const role = await tree.getRole(current.ref)
    if (isListItem(role)) {
      if (isCopyLabel(await tree.getName(current.ref))) return current.ref
      const labels = await collectAllTextNames(tree, current.ref)
      if (labels.some(isCopyLabel)) return current.ref
    }
    if (current.depth < MAX_DEPTH) {
      const children = await childrenOf(tree, current.ref)
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push({ ref: children[index]!, depth: current.depth + 1 })
      }
    }
  }
  return null
}

/** 消息选中后操作栏里的“复制”按钮矩形；没有操作栏时返回 null。 */
export async function copyButtonRect(): Promise<AccessibleRect | null> {
  const tree = await openQqTree()
  return copyButtonRectWithTree(tree)
}

async function copyButtonRectWithTree(tree: AtSpiTree): Promise<AccessibleRect | null> {
  const ops = await findFirstByClassToken(tree, tree.root, 'forward-ops')
  if (ops === null) return null
  const item = await findCopyItem(tree, ops)
  if (item === null) return null
  if (await tree.isOffscreen(item)) return null
  const bounds = await tree.getBounds(item)
  if (bounds === null || bounds.width <= 0 || bounds.height <= 0) return null
  return bounds
}

/** “复制”项内部的按钮支持 press 动作时直接触发；没有则返回 false。 */
export async function invokeCopyButton(): Promise<boolean> {
  const tree = await openQqTree()
  return invokeCopyButtonWithTree(tree)
}

async function invokeCopyButtonWithTree(tree: AtSpiTree): Promise<boolean> {
  const ops = await findFirstByClassToken(tree, tree.root, 'forward-ops')
  if (ops === null) return false
  const item = await findCopyItem(tree, ops)
  if (item === null) return false
  for (const child of await childrenOf(tree, item)) {
    if (await tree.getRole(child) !== 'button') continue
    return tree.invokeAction(child, ['press', 'click'])
  }
  return false
}

async function firstChatNamePointWithTree(tree: AtSpiTree): Promise<{ x: number; y: number } | null> {
  const list = await findFirstByClassToken(tree, tree.root, 'recent-contact-list')
  if (list === null) throw new Error('无障碍树里没有找到会话列表（recent-contact-list）')
  const items = await collectByClassToken(tree, list, 'recent-contact-item')
  if (items.length === 0) return null
  return chatItemPoint(tree, items[0]!)
}

export async function firstChatNamePoint(): Promise<{ x: number; y: number } | null> {
  const tree = await openQqTree()
  return firstChatNamePointWithTree(tree)
}

export async function inConversation(): Promise<boolean> {
  const tree = await openQqTree()
  return (await findFirstByClassToken(tree, tree.root, 'chat-input-area')) !== null
}

async function messageSender(tree: AtSpiTree, container: AccessibleRef): Promise<string> {
  const avatar = await findFirstByClassToken(tree, container, 'avatar-span')
  if (avatar !== null) {
    const name = await tree.getName(avatar)
    if (name.trim() !== '') return name
  }
  const userName = await findFirstByClassToken(tree, container, 'user-name')
  if (userName !== null) {
    for (const child of await childrenOf(tree, userName)) {
      if (!isTextRole(await tree.getRole(child))) continue
      const name = await tree.getName(child)
      if (name.trim() !== '') return name
    }
  }
  return ''
}

async function messageText(tree: AtSpiTree, container: AccessibleRef): Promise<string> {
  const content = await findFirstByClassToken(tree, container, 'message-content')
  if (content === null) return ''
  return (await collectTexts(tree, content)).join('')
}

/** 读取当前聊天消息列表（ml-list 下的 ml-item）里已实例化的消息。 */
export async function chatMessages(): Promise<TreeMessage[]> {
  const tree = await openQqTree()
  return chatMessagesWithTree(tree)
}

/**
 * 框选起点：最后一条可见消息行内、靠左的位置（绝对 X 坐标）。
 * 固定坐标在消息较少的会话里会落到消息下方空白处，框选不会开始；
 * 读不到可见消息时返回 null，由调用方回退到布局坐标。
 */
export interface MessageDragCandidate {
  offscreen: boolean
  bounds: AccessibleRect | null
}

export function pickMessageDragStart(
  candidates: MessageDragCandidate[],
  viewport: AccessibleRect
): { x: number; y: number } | null {
  let point: { x: number; y: number } | null = null
  for (const candidate of candidates) {
    if (candidate.offscreen || candidate.bounds === null) continue
    const rect = candidate.bounds
    const left = Math.max(rect.x, viewport.x)
    const top = Math.max(rect.y, viewport.y)
    const right = Math.min(rect.x + rect.width, viewport.x + viewport.width)
    const bottom = Math.min(rect.y + rect.height, viewport.y + viewport.height)
    if (right <= left || bottom <= top) continue
    point = {
      x: Math.trunc(left + Math.min(50, (right - left) * 0.1)),
      y: Math.trunc((top + bottom) / 2)
    }
  }
  return point
}

export async function messageDragStart(): Promise<{ x: number; y: number } | null> {
  const tree = await openQqTree()
  const root = await findFirstByClassToken(tree, tree.root, 'ml-root')
  if (root === null) return null
  const viewport = await tree.getBounds(root)
  if (viewport === null) return null
  const list = await findFirstByClassToken(tree, root, 'ml-list')
  if (list === null) return null
  const items = await collectByClassToken(tree, list, 'ml-item')
  const candidates: MessageDragCandidate[] = []
  for (const item of items) {
    candidates.push({ offscreen: await tree.isOffscreen(item), bounds: await tree.getBounds(item) })
  }
  return pickMessageDragStart(candidates, viewport)
}

async function chatMessagesWithTree(tree: AtSpiTree): Promise<TreeMessage[]> {
  const list = await findFirstByClassToken(tree, tree.root, 'ml-list')
  if (list === null) return []
  const items = await collectByClassToken(tree, list, 'ml-item')
  const result: TreeMessage[] = []
  let lastTime = ''
  for (const item of items) {
    const timestamp = await findFirstByClassToken(tree, item, 'message__timestamp')
    let time = timestamp === null ? '' : (await firstNonEmptyText(tree, timestamp)) ?? ''
    if (time === '') time = lastTime
    else lastTime = time
    const container = await findFirstByClassToken(tree, item, 'message-container')
    if (container === null) continue
    const classTokens = await tree.getClassTokens(container)
    const ownByMyself = classTokens.includes('message-container--self')
    const text = await messageText(tree, container)
    if (text === '') continue
    const sender = await messageSender(tree, container)
    result.push({
      id: await tree.getAccessibleId(item),
      sender,
      text,
      time,
      ownByMyself,
      offscreen: await tree.isOffscreen(item)
    })
  }
  return result
}

/** 把无障碍树里的文本消息转换成 ChatContent（快速模式）。 */
export function buildFastChatContents(messages: TreeMessage[], ownName: string): ChatContent[] {
  const result: ChatContent[] = []
  for (const message of messages) {
    if (message.offscreen) continue
    const text = message.text.trim()
    if (text === '') continue
    const username = lookupUsername(text) ?? (
      message.ownByMyself
        ? ownName.trim()
        : message.sender.trim() !== ''
          ? message.sender.trim()
          : '未知'
    )
    result.push({
      username,
      imagePaths: [],
      text,
      time: message.time,
      ownByMyself: message.ownByMyself
    })
  }
  return result
}

/** 消息文字 -> 用户名（null 表示同名文字来自不同发送者，不可靠）。 */
export const USERNAME_TABLE_CAPACITY = 3000
const usernameTable = new FifoMap<string, string | null>(USERNAME_TABLE_CAPACITY)

/** 用框选复制得到的真实用户名，按“消息文字相等”更新对应表。 */
export function learnUsernamesFromCopy(
  parsed: ChatContent[],
  before: TreeMessage[],
  after: TreeMessage[]
): number {
  const snapshotTexts = new Set<string>()
  for (const message of [...before, ...after]) {
    if (message.offscreen) continue
    const text = message.text.trim()
    if (text !== '') snapshotTexts.add(text)
  }
  let matched = 0
  for (const message of parsed) {
    const text = message.text.trim()
    const username = message.username.trim()
    if (text === '' || username === '' || !snapshotTexts.has(text)) continue
    matched += 1
    if (!usernameTable.has(text)) {
      usernameTable.set(text, username)
    } else {
      const existing = usernameTable.get(text)
      if (existing !== null && existing !== undefined && existing !== username) {
        usernameTable.set(text, null)
      }
    }
  }
  return matched
}

export function lookupUsername(text: string): string | null {
  const value = usernameTable.get(text.trim())
  return value ?? null
}

export function resetUsernameTable(): void {
  usernameTable.clear()
}

/** 在系统提示词结尾追加当前聊天名称。 */
export function formatPromptWithChatName(systemPrompt: string, chatName: string): string {
  const trimmed = systemPrompt.trimEnd()
  if (trimmed === '') return `当前聊天名称：${chatName}`
  return `${trimmed}\n当前聊天名称：${chatName}`
}

/** 读取树里是否已经能拿到会话列表（用于判断无障碍树是否可用）。 */
export async function accessibilityTreeAvailable(): Promise<boolean> {
  try {
    const tree = await openQqTree()
    return (await findFirstByClassToken(tree, tree.root, 'recent-contact-list')) !== null
  } catch {
    return false
  }
}
