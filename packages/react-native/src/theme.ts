/** The look of the light and the bubble. Pass your app's current colors: when its light or dark mode changes them, the tour follows. */
export interface KlavozTheme {
  /** Buttons and the frame around the control, default #3D45AA. */
  accent?: string
  /** Text on the accent color, default white. */
  onAccent?: string
  /** The bubble: its background, text, quieter text and borders. Default: a light card. */
  background?: string
  text?: string
  muted?: string
  border?: string
  /** Corner radius, default 12. */
  radius?: number
  /** Font family as loaded in the app, default the system font. */
  font?: string
}

export const DEFAULT_THEME = {
  accent: '#3D45AA', onAccent: '#fff', background: '#fff', text: '#1b1d2a', muted: '#6b6f85', border: '#dcdde3', radius: 12
}
