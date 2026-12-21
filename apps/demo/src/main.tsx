import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { KlavozProvider, KlavozChat, useKlavoz } from '@klavoz/react'
import { App } from './App'
import './styles.css'

const server = (import.meta as { env?: Record<string, string> }).env?.VITE_KLAVOZ_SERVER || 'http://localhost:8787'

/** With ?eval in the address the Klavoz instance is on window.klavoz, for the tour evals in apps/eval. */
function EvalHook() {
  const { klavoz } = useKlavoz()
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('eval')) return
    const w = window as unknown as { klavoz?: unknown }
    w.klavoz = klavoz
    return () => { if (w.klavoz === klavoz) delete w.klavoz }
  }, [klavoz])
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <KlavozProvider server={server} debug={new URLSearchParams(window.location.search).has('debug')} userData={{ contacts: ['Ada Lovelace', 'Alan Turing'] }}>
      <App />
      <EvalHook />
      <KlavozChat
        variant="floating"
        title="Acme help"
        welcome="Hi! Ask me how to do anything in Acme CRM, and I'll show you on the screen."
        suggestions={['How do I add a contact?', 'How do I create a deal?', 'Where can I export my data?']}
      />
    </KlavozProvider>
  </StrictMode>
)
