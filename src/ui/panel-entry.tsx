import { createRoot } from 'react-dom/client'
import { SidePanel } from './SidePanel'
import { Provider } from './state'
import './theme.css'
import './sidepanel.css'

document.documentElement.dataset.surface = 'panel'
createRoot(document.getElementById('root')!).render(
  <Provider>
    <SidePanel />
  </Provider>
)
