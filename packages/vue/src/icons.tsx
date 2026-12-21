import type { VNode } from 'vue'

const svg = (size: number, children: VNode[]) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={2} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{children}</svg>
)

export const chatIcon = () => svg(24, [<path d="M5 5h14a1 1 0 011 1v9a1 1 0 01-1 1H10l-4 3v-3H5a1 1 0 01-1-1V6a1 1 0 011-1z" />])
export const gearIcon = () => svg(18, [
  <circle cx="12" cy="12" r="3" />,
  <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" />
])
export const minusIcon = () => svg(18, [<path d="M6 12h12" />])
export const sendIcon = () => svg(18, [<path d="M5 12h14M13 6l6 6-6 6" />])
export const stopIcon = () => svg(18, [<rect x="7" y="7" width="10" height="10" rx="1.5" />])
export const tourIcon = () => svg(16, [<circle cx="12" cy="12" r="9" />, <path d="M15.5 8.5l-2 5-5 2 2-5z" />])
