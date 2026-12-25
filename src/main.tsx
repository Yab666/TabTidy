import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import './ui/bookmarks.css'
import './ui/theme.css'
import './ui/views.css'
import './ui/workspace.css'

createRoot(document.getElementById('root')!).render(<App />)
