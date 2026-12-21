import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { KlavozProvider, KlavozChat, useKlavoz } from '@klavoz/react'
import { App } from './App'
import './styles.css'

const server = (import.meta as { env?: Record<string, string> }).env?.VITE_KLAVOZ_SERVER || 'http://localhost:8787'

// What's new: shown once per browser, each item starts a tour.
function WhatsNew() {
  const { klavoz } = useKlavoz()
  useEffect(() => {
    klavoz.announce({ id: 'demo-0.4', items: [{ text: 'Export your contacts and deals as a file.', goal: 'Export my data', hint: 'Settings, the Data tab, then Export.' }] })
  }, [klavoz])
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <KlavozProvider server={server} debug={new URLSearchParams(window.location.search).has('debug')} userData={{ contacts: ['Ada Lovelace', 'Alan Turing'] }}
      appVersion="demo-0.4"
      assist
      handoff={{ user: { name: 'Demo user' }, onRequest: request => { console.info('Klavoz handoff (a real app sends this to its help desk):', request) } }}>
      <App />
      <WhatsNew />
      <KlavozChat
        variant="floating"
        title="Acme help"
        welcome="Hi! Ask me how to do anything in Acme CRM, and I'll show you on the screen."
        suggestions={['How do I add a contact?', 'How do I create a deal?', 'Where can I export my data?']}
      />
    </KlavozProvider>
  </StrictMode>
)
