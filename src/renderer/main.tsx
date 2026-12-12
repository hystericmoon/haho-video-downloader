import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import App from './App'
import '@fontsource-variable/inter/wght.css'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user"><App /></MotionConfig>
)
