/**
 * What the scanner never clicks and never follows. It explores an app the way a careful new user would: it opens pages,
 * tabs and menus, and nothing that changes data, spends money, sends something or ends the session. When in doubt, a
 * control is left alone; it can still go in the map, it is only not used.
 */

/**
 * Words that keep a control from being clicked, by what clicking would risk. English words are matched as whole words
 * ("Delete", "delete all"; "Posts" or "Runs" do not match "post" or "run"). Turkish stems are matched at the start of a
 * word, since Turkish adds endings ("silin", "gönderiliyor"); a word that only starts the same way is left alone too.
 */
export const DENY = {
  loss: {
    words: ['delete', 'remove', 'destroy', 'erase', 'purge', 'wipe', 'discard', 'drop', 'clear', 'reset', 'truncate', 'trash',
      'archive', 'unlink', 'disconnect', 'uninstall', 'revoke', 'deactivate', 'disable', 'terminate', 'kill', 'cancel'],
    stems: ['sil', 'kaldır', 'temizle', 'sıfırla', 'boşalt', 'iptal', 'vazgeç', 'arşivle', 'devre dışı']
  },
  change: {
    words: ['save', 'submit', 'apply', 'confirm', 'approve', 'reject', 'accept', 'decline', 'update', 'import', 'upload',
      'restore', 'rollback', 'deploy', 'publish', 'unpublish', 'merge', 'run', 'execute', 'trigger', 'start', 'stop',
      'restart', 'retry', 'rerun', 'resend', 'regenerate', 'rotate', 'duplicate', 'clone', 'move', 'transfer'],
    stems: ['kaydet', 'yayınla', 'onayla', 'reddet', 'kabul', 'güncelle', 'yükle', 'içe aktar', 'geri yükle', 'çalıştır',
      'başlat', 'durdur', 'tekrarla', 'taşı', 'kopyala']
  },
  money: {
    words: ['pay', 'purchase', 'buy', 'checkout', 'order', 'subscribe', 'unsubscribe', 'upgrade', 'downgrade', 'charge',
      'refund', 'donate'],
    stems: ['öde', 'satın', 'sipariş ver', 'abone ol', 'yükselt']
  },
  sending: {
    words: ['send', 'post', 'share', 'invite', 'notify', 'reply', 'forward'],
    stems: ['gönder', 'paylaş', 'davet', 'bildir', 'yanıtla']
  },
  session: {
    words: ['logout', 'signout', 'log out', 'sign out', 'log off', 'sign off', 'exit'],
    stems: ['çıkış', 'oturumu kapat', 'oturumu sonlandır']
  }
} as const

/**
 * A link only opens a page, so only the words of losing data and of ending the session stop it: "Orders" or
 * "Siparişler" in a menu are pages to see. Buttons, tabs and menus are checked against every group.
 */
const LINK_GROUPS = ['loss', 'session'] as const

/** Addresses no crawler should open: they end the session or change something on a plain GET. */
export const DENY_HREF = /(log-?out|sign-?out|log-?off|sign-?off|\/exit\b|\/delete|\/remove|\/destroy|\/unsubscribe|\/cancel|\/revoke|\/reset)/i

/** Files, not pages: following them only downloads something. */
export const FILE_HREF = /\.(pdf|zip|gz|tgz|rar|7z|csv|xlsx?|docx?|pptx?|json|xml|txt|png|jpe?g|gif|svg|webp|mp[34]|mov|avi|exe|msi|dmg|apk)(\?|#|$)/i

/** What the scanner knows about a control when deciding. */
export interface DenyInput {
  label: string
  tour?: string | null
  /** button, link, tab... */
  role?: string
  href?: string | null
  /** A submit button (type=submit, or a plain button inside a form). */
  submit?: boolean
  /** Inside a form: clicking may send it. */
  inForm?: boolean
  /** Marked as dangerous by a class or attribute (danger, destructive, data-method=delete...). */
  danger?: boolean
  /** A link with a download attribute. */
  download?: boolean
}

// Both ways of lowering: English "INVITE" is "invite", Turkish "ÇIKIŞ" is "çıkış".
const fold = (text: string) => `${text.toLowerCase()} ${text.toLocaleLowerCase('tr')}`.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()

/** The reason a control must not be clicked or followed, or null when it is safe to explore. */
export function denyReason(c: DenyInput): string | null {
  if (c.submit) return 'submits a form'
  if (c.inForm && c.role !== 'tab' && c.role !== 'link') return 'inside a form'
  if (c.danger) return 'marked as dangerous'
  if (c.download) return 'downloads a file'
  const text = fold(`${c.label} ${c.tour ?? ''}`)
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const joined = ` ${words.join(' ')} `
  const groups = c.role === 'link' ? LINK_GROUPS : (Object.keys(DENY) as (keyof typeof DENY)[])
  for (const g of groups) {
    for (const w of DENY[g].words) if (joined.includes(` ${w} `)) return `says "${w}"`
    for (const s of DENY[g].stems) if (joined.includes(` ${s}`)) return `says "${s}"`
  }
  if (c.href) {
    if (/^(mailto|tel|sms|javascript|data|blob):/i.test(c.href)) return 'not a page'
    let path = c.href
    try { const u = new URL(c.href, 'http://x'); path = u.pathname + u.hash } catch { /* keep the raw text */ }
    if (DENY_HREF.test(path)) return 'its address ends the session or changes data'
    if (FILE_HREF.test(path)) return 'links to a file'
  }
  return null
}
