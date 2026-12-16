import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { LanguageProvider } from './i18n';
import { registerServiceWorker } from './utils/webPush';
import LiveTerminalApp from './components/live-terminal/LiveTerminalApp';

/**
 * The live terminal is public: /terminal (board) and /terminal/ndeshje/<id> (one match) render
 * before sign-in and never touch the sportsbook shell. Every other address is the normal app.
 */
const isTerminalPath = () => /^\/terminal(\/|$)/.test(window.location.pathname);

const startApp = () => {
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    console.error("Failed to find root element");
    return;
  }

  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <LanguageProvider>
        {isTerminalPath() ? <LiveTerminalApp /> : <App />}
      </LanguageProvider>
    </React.StrictMode>
  );
};

startApp();
registerServiceWorker();
