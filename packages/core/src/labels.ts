import type { Labels } from './types.js'

export const labelsEn: Labels = {
  tourTitle: 'Guided tour',
  step: 'Step {n}',
  reading: 'Reading the screen',
  thinking: 'Working out the next step...',
  next: 'Next',
  skip: 'Skip',
  retry: 'Retry',
  finish: 'Finish',
  close: 'Close',
  timeout: 'Still there? The tour is paused. Retry to continue from where you are.',
  goalReached: 'Done. You reached the goal.',
  error: 'Something went wrong.',
  showMe: 'Show me',
  showingYou: 'Showing you: {goal}',
  chatTitle: 'Assistant',
  placeholder: 'Ask how to do something...',
  send: 'Send',
  stop: 'Stop',
  openChat: 'Open assistant',
  minimize: 'Minimize',
  settings: 'Settings',
  model: 'Model',
  defaultModel: 'Server default',
  temperature: 'Temperature',
  maxTokens: 'Max tokens',
  tourMode: 'Tour mode',
  modeAuto: 'Auto',
  modeTagged: 'Tagged',
  modeUntagged: 'Untagged',
  clear: 'Clear chat'
}

export const labelsTr: Labels = {
  tourTitle: 'Rehberli tur',
  step: 'Adım {n}',
  reading: 'Ekran okunuyor',
  thinking: 'Sonraki adım hazırlanıyor...',
  next: 'İleri',
  skip: 'Atla',
  retry: 'Tekrar dene',
  finish: 'Bitir',
  close: 'Kapat',
  timeout: 'Orada mısın? Tur duraklatıldı. Bulunduğun yerden devam etmek için tekrar dene.',
  goalReached: 'Tamam. Hedefe ulaştın.',
  error: 'Bir şeyler ters gitti.',
  showMe: 'Göster',
  showingYou: 'Gösteriliyor: {goal}',
  chatTitle: 'Asistan',
  placeholder: 'Bir şeyin nasıl yapıldığını sor...',
  send: 'Gönder',
  stop: 'Durdur',
  openChat: 'Asistanı aç',
  minimize: 'Küçült',
  settings: 'Ayarlar',
  model: 'Model',
  defaultModel: 'Sunucu varsayılanı',
  temperature: 'Sıcaklık',
  maxTokens: 'En çok token',
  tourMode: 'Tur modu',
  modeAuto: 'Otomatik',
  modeTagged: 'Etiketli',
  modeUntagged: 'Etiketsiz',
  clear: 'Sohbeti temizle'
}

/** Fills {name} placeholders. */
export function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all))
}
