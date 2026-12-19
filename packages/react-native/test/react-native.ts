/** A stand-in for React Native: trees of fibers as Fabric makes them, with places on the screen. */
export const Dimensions = { get: () => ({ width: 400, height: 800 }) }
export const StyleSheet = {
  flatten: (style: unknown): unknown => (Array.isArray(style) ? Object.assign({}, ...style.map(StyleSheet.flatten)) : style ?? {})
}

export const getPublicInstanceFromInternalInstanceHandle = (f: any) => f.stateNode?.canonical?.publicInstance ?? null

type Node = any
type Child = Node | string | null | false

const link = (parent: Node, kids: Child[]) => {
  let last: Node = null
  for (const kid of kids) {
    if (!kid) continue
    const node = typeof kid === 'string' ? { tag: 6, type: null, memoizedProps: kid, memoizedState: null, stateNode: {}, child: null, sibling: null } : kid
    node.return = parent
    node.sibling = null
    if (last) last.sibling = node
    else parent.child = node
    last = node
  }
  return parent
}

/** A host view: `at` is [x, y, width, height]; without it the view has no place of its own. */
export function host(type: string, props: Record<string, unknown> = {}, at: number[] | null = null, ...kids: Child[]): Node {
  const node: Node = { tag: 5, type, memoizedProps: props, memoizedState: null, child: null, sibling: null, return: null, at }
  node.stateNode = {
    canonical: {
      currentProps: props,
      publicInstance: {
        __internalInstanceHandle: node,
        getBoundingClientRect: () => {
          const [x, y, width, height] = node.at ?? [0, 0, 0, 0]
          return { x, y, width, height }
        }
      }
    }
  }
  return link(node, kids)
}

export const text = (value: string) => host('RCTText', {}, null, value)
export const button = (label: string, at: number[], props: Record<string, unknown> = {}, ...kids: Child[]) =>
  host('RCTView', { accessible: true, accessibilityRole: 'button', onClick: () => undefined, ...props }, at, text(label), ...kids)
export const field = (placeholder: string, at: number[], props: Record<string, unknown> = {}) =>
  host('AndroidTextInput', { placeholder, mostRecentEventCount: 0, ...props }, at)
/** React's Offscreen: a frozen or suspended part stays in the tree. */
export const offscreen = (hidden: boolean, ...kids: Child[]) =>
  link({ tag: 22, type: null, memoizedProps: null, memoizedState: hidden ? {} : null, stateNode: null, child: null, sibling: null }, kids)

/** Puts a screen in an app and returns the view Klavoz starts from. */
export function mount(...kids: Child[]) {
  const app = host('RCTView', {}, [0, 0, 400, 800], ...kids)
  const root: Node = link({ tag: 3, type: null, memoizedProps: null, memoizedState: null, stateNode: {}, child: null, sibling: null, return: null }, [app])
  root.stateNode.current = root
  return {
    view: app.stateNode.canonical.publicInstance,
    /** Draws another screen in its place. */
    show: (...next: Child[]) => { app.child = null; link(app, next) }
  }
}
