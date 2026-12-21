import { describe, expect, it } from 'vitest'
import { denyReason } from '../src/deny.js'

const button = (label: string, extra = {}) => denyReason({ label, role: 'button', ...extra })
const link = (label: string, href: string) => denyReason({ label, role: 'link', href })

describe('deny list', () => {
  it('stops buttons that lose or change data, spend money, send or end the session', () => {
    for (const label of ['Delete', 'Remove member', 'Pay now', 'Send invoice', 'Submit', 'Log out', 'Sign out', 'Save', 'Cancel subscription', 'Invite people'])
      expect(button(label), label).not.toBeNull()
  })

  it('knows Turkish words with their endings', () => {
    for (const label of ['Sil', 'Kaydı sil', 'Öde', 'Ödemeyi tamamla', 'Gönder', 'Mesajı gönderin', 'ÇIKIŞ', 'Oturumu kapat', 'Kaydet'])
      expect(button(label), label).not.toBeNull()
  })

  it('lets through what only opens something', () => {
    for (const label of ['Settings', 'Posts', 'Runs', 'More', 'Account menu', 'Data', 'Filters', 'Ayarlar', 'Raporlar'])
      expect(button(label), label).toBeNull()
  })

  it('reads the tag too', () => {
    expect(denyReason({ label: '🗑', tour: 'contact-delete', role: 'button' })).not.toBeNull()
  })

  it('stops submit buttons, buttons in forms, dangerous marks and downloads', () => {
    expect(button('Next', { submit: true })).toBe('submits a form')
    expect(button('Add row', { inForm: true })).toBe('inside a form')
    expect(button('Go', { danger: true })).toBe('marked as dangerous')
    expect(denyReason({ label: 'Report', role: 'link', href: '/r', download: true })).toBe('downloads a file')
  })

  it('checks links only for losing data and the session: a menu of orders is a page', () => {
    expect(link('Orders', '/orders')).toBeNull()
    expect(link('Siparişler', '/siparisler')).toBeNull()
    expect(link('Buy', '/pricing')).toBeNull()
    expect(link('Sign out', '/session')).not.toBeNull()
    expect(link('Bye', '/auth/logout')).not.toBeNull()
    expect(link('Item', '/items/4/delete')).not.toBeNull()
    expect(link('Manual', '/docs/manual.pdf')).toBe('links to a file')
    expect(link('Mail us', 'mailto:a@b.c')).toBe('not a page')
  })
})
