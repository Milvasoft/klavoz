/** The route as Klavoz sees it: the path, plus the hash of a hash router. Query strings are left out. */
export function routeOf(url: string): string {
  const u = new URL(url)
  const hash = u.hash.startsWith('#/') ? u.hash.split('?')[0] : ''
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname
  return path + hash
}

/** A path piece that names one record, not a page: 42, a uuid, a long id. */
const RECORD = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{12,}|(?=[^/]*\d)[\w-]{16,}|[^/]*@[^/]*)$/i

/** /contacts/42/edit → /contacts/:id/edit, so one record stands for all of them. */
export function routePattern(route: string): string {
  return route.split('/').map(p => (RECORD.test(decodeURIComponentSafe(p)) ? ':id' : p)).join('/')
}

/** Whether the route is about one record. */
export const isRecordRoute = (route: string) => routePattern(route).includes(':id')

const decodeURIComponentSafe = (p: string) => { try { return decodeURIComponent(p) } catch { return p } }

/** The address without its hash when the hash is not a route, for comparing and visiting. */
export function pageUrl(href: string): string {
  const u = new URL(href)
  if (!u.hash.startsWith('#/')) u.hash = ''
  return u.toString()
}

export function sameOrigin(a: string, b: string): boolean {
  try { return new URL(a).origin === new URL(b).origin } catch { return false }
}
