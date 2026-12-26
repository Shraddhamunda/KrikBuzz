import '@fontsource/mukta/400.css';
import '@fontsource/mukta/600.css';
import '@fontsource/teko/500.css';
import '@fontsource/teko/600.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SessionProvider } from './session';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <App />
    </SessionProvider>
  </StrictMode>,
);
