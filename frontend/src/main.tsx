import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
// Self-hosted variable fonts: no third-party request, and every weight the UI
// uses is a real master rather than a browser-synthesised bold. The `wdth` file
// carries the width axis as well.
import '@fontsource-variable/ibm-plex-sans/wdth.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
