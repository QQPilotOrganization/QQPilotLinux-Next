/**
 * 最小化的 `x11`（node-x11 4.x）类型声明。
 * 这个包是纯 JS 实现，没有自带 .d.ts；这里只声明 QQPilot 用到的
 * core requests 与 XTEST 扩展，避免引入 @types/x11（不存在）。
 */
declare module 'x11' {
  export interface X11WindowAttributes {
    mapState: number
    overrideRedirect: boolean
    klass: number
  }

  export interface X11Geometry {
    x: number
    y: number
    width: number
    height: number
    borderWidth: number
    depth: number
  }

  export interface X11Property {
    type: number
    bytesAfter: number
    data: Buffer
  }

  export interface X11TranslateResult {
    sameScreen: boolean
    child: number
    destX: number
    destY: number
  }

  export interface X11QueryPointerResult {
    rootX: number
    rootY: number
    winX: number
    winY: number
    mask: number
    root: number
    child: number
  }

  export interface X11Client {
    AllocID(): number
    GetGeometry(wid: number, cb: (err: unknown, geometry: X11Geometry) => void): void
    TranslateCoordinates(
      srcWid: number,
      dstWid: number,
      srcX: number,
      srcY: number,
      cb: (err: unknown, result: X11TranslateResult) => void
    ): void
    InternAtom(onlyIfExists: boolean, name: string, cb: (err: unknown, atom: number) => void): void
    GetProperty(
      remove: number,
      wid: number,
      atom: number,
      type: number,
      offset: number,
      length: number,
      cb: (err: unknown, property: X11Property) => void
    ): void
    GetWindowAttributes(wid: number, cb: (err: unknown, attrs: X11WindowAttributes) => void): void
    ConfigureWindow(wid: number, options: Record<string, number>): void
    SendClientMessage(
      destination: number,
      wid: number,
      messageType: number,
      format: number,
      data: number[],
      eventMask: number,
      cb?: () => void
    ): void
    QueryPointer(wid: number, cb: (err: unknown, pointer: X11QueryPointerResult) => void): void
    require(name: string, cb: (err: unknown, extension: any) => void): void
    on(event: string, cb: (event: unknown) => void): void
    close(): void
  }

  export interface X11Display {
    client: X11Client
    screen: Array<{ root: number; width_in_pixels: number; height_in_pixels: number }>
  }

  export function createClient(cb: (err: unknown, display: X11Display) => void): void
  export function createClient(options: Record<string, unknown>, cb: (err: unknown, display: X11Display) => void): void
  export const eventMask: Record<string, number>

  const x11: {
    createClient: typeof createClient
    eventMask: typeof eventMask
  }
  export default x11
}
