import type { TourLog } from './types.js'
import { DEFAULT_SETTINGS, type Settings, type SiteData, type TabState } from './types.js'

const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.sync.get(SETTINGS_KEYS)
  return { ...DEFAULT_SETTINGS, ...(got as Partial<Settings>) }
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.sync.set(s)
}

export function isSettingsChange(changes: Record<string, chrome.storage.StorageChange>): boolean {
  return SETTINGS_KEYS.some(k => k in changes)
}

/** The admin key stays on this device (chrome.storage.local), it is not synced. */
export async function loadAdminKey(): Promise<string> {
  const got = await chrome.storage.local.get('adminKey')
  return typeof got.adminKey === 'string' ? got.adminKey : ''
}

export async function saveAdminKey(key: string): Promise<void> {
  await chrome.storage.local.set({ adminKey: key })
}

export async function loadEnabledOrigins(): Promise<string[]> {
  const got = await chrome.storage.sync.get('enabledOrigins')
  return Array.isArray(got.enabledOrigins) ? (got.enabledOrigins as string[]) : []
}

export async function setOriginEnabled(origin: string, on: boolean): Promise<string[]> {
  const list = (await loadEnabledOrigins()).filter(o => o !== origin)
  if (on) list.push(origin)
  await chrome.storage.sync.set({ enabledOrigins: list })
  return list
}

export const siteKey = (origin: string): string => `site:${origin}`

export async function loadSite(origin: string): Promise<SiteData> {
  const key = siteKey(origin)
  const got = await chrome.storage.local.get(key)
  const data = got[key] as Partial<SiteData> | undefined
  return { tags: data?.tags ?? [], goals: data?.goals ?? [] }
}

export async function saveSite(origin: string, data: SiteData): Promise<void> {
  await chrome.storage.local.set({ [siteKey(origin)]: data })
}

export const logKey = (tabId: number): string => `log:${tabId}`
export const tabKey = (tabId: number): string => `tab:${tabId}`

export async function loadLog(tabId: number): Promise<TourLog[]> {
  const got = await chrome.storage.session.get(logKey(tabId))
  return (got[logKey(tabId)] as TourLog[] | undefined) ?? []
}

export async function loadTabState(tabId: number): Promise<TabState> {
  const got = await chrome.storage.session.get(tabKey(tabId))
  return { launcher: false, recording: false, playing: null, ...(got[tabKey(tabId)] as Partial<TabState> | undefined) }
}

export async function saveTabState(tabId: number, state: TabState): Promise<void> {
  await chrome.storage.session.set({ [tabKey(tabId)]: state })
}

/** http(s) origins only; chrome://, file:// and the Web Store cannot run content scripts. */
export function originOf(url: string | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.hostname === 'chrome.google.com' || u.hostname === 'chromewebstore.google.com') return null
    return u.origin
  } catch {
    return null
  }
}

/** Host permission pattern for an origin. Match patterns do not carry ports, so this covers every port of the host. */
export function originPattern(origin: string): string {
  const u = new URL(origin)
  return `${u.protocol}//${u.hostname}/*`
}

/** Server base without the trailing slash. */
export function normalizeServer(url: string): string {
  return url.trim().replace(/\/+$/, '')
}
