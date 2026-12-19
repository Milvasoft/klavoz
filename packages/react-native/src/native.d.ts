declare const __DEV__: boolean

declare module 'react-native/Libraries/ReactNative/RendererProxy' {
  export function getPublicInstanceFromInternalInstanceHandle(handle: unknown): unknown
}
