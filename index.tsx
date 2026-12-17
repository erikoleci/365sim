import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { LanguageProvider } from './i18n';
import { registerServiceWorker } from './utils/webPush';
import GreyhoundBoard from './components/greyhound/GreyhoundBoard';

/**
 * The greyhound board is public: /greyhound renders before sign-in and never touches the
 * sportsbook shell. Every other address is the normal app.
 */
const isGreyhoundPath = () => /^\/greyhound(\/|$)/.test(window.location.pathname);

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
        {isGreyhoundPath() ? <GreyhoundBoard /> : <App />}
      </LanguageProvider>
    </React.StrictMode>
  );
};

startApp();
registerServiceWorker();
