import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { Station } from './station'

createRoot(document.getElementById('root')!).render(
  <StrictMode><Station /></StrictMode>,
)
