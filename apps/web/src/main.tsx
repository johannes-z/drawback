import '@drawback/ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/app.js';
import { attachPersistence } from './features/persistence/persistence.js';
import { editor } from './lib/editor.js';

attachPersistence(editor);

const root = document.getElementById('root');

if (root === null) {
  throw new Error('Missing #root.');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
