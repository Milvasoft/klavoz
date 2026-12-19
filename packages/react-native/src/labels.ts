/** Every string the mobile UI shows. English by default; `labelsTr` is the Turkish set. */
export interface Labels {
  /** Header of a step; {n} is the step number. */
  step: string
  /** Header while the next step is being written. */
  reading: string
  thinking: string
  /** Header of the last bubble. */
  done: string
  next: string
  skip: string
  retry: string
  finish: string
  close: string
  timeout: string
  /** Shown when the app reports the goal was reached (goalReached()). */
  goalReached: string
  error: string
  /** The button that opens the question. */
  open: string
  /** Title of the question. */
  ask: string
  placeholder: string
  showMe: string
}

export const labelsEn: Labels = {
  step: 'Step {n}',
  reading: 'Reading the screen',
  thinking: 'Working out the next step...',
  done: 'Done',
  next: 'Next',
  skip: 'Skip',
  retry: 'Retry',
  finish: 'Finish',
  close: 'Close',
  timeout: 'Still there? The tour is paused. Retry to continue from where you are.',
  goalReached: 'Done. You reached the goal.',
  error: 'Something went wrong.',
  open: 'How do I…?',
  ask: 'What do you want to do?',
  placeholder: 'Ask how to do something...',
  showMe: 'Show me'
}

export const labelsTr: Labels = {
  step: 'Adım {n}',
  reading: 'Ekran okunuyor',
  thinking: 'Sonraki adım hazırlanıyor...',
  done: 'Tamam',
  next: 'İleri',
  skip: 'Atla',
  retry: 'Tekrar dene',
  finish: 'Bitir',
  close: 'Kapat',
  timeout: 'Orada mısın? Tur duraklatıldı. Bulunduğun yerden devam etmek için tekrar dene.',
  goalReached: 'Tamam. Hedefe ulaştın.',
  error: 'Bir şeyler ters gitti.',
  open: 'Nasıl yaparım?',
  ask: 'Ne yapmak istiyorsun?',
  placeholder: 'Bir şeyin nasıl yapıldığını sor...',
  showMe: 'Göster'
}
