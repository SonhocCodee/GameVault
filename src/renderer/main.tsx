import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { OverlayView } from './components/OverlayView';
import './index.css';

// External files must be handled by an upload zone, never navigate Electron.
for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, (event) => {
    const drag = event as DragEvent;
    if (!drag.dataTransfer?.types.includes('Files')) return;
    drag.preventDefault();
    if (type === 'dragover') drag.dataTransfer.dropEffect = 'none';
  });
}

const isOverlayMode = new URLSearchParams(window.location.search).get('mode') === 'overlay';

if (isOverlayMode) {
  document.documentElement.classList.add('gv-overlay-mode');
  document.documentElement.style.background = 'transparent';
  document.documentElement.style.backgroundColor = 'transparent';
  document.body.classList.remove('bg-[#0e1015]');
  document.body.style.background = 'transparent';
  document.body.style.backgroundColor = 'transparent';
  document.body.style.overflow = 'hidden';
}

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      {isOverlayMode ? <OverlayView /> : <App />}
    </React.StrictMode>
  );
}
