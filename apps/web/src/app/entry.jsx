import React, {Suspense, lazy, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ROUTES, resolveRoute} from '../shared/routes.js';
import '../themes/royal-duo/tokens.css';
import '../themes/royal-duo/templates.css';
import '../design-system/app.css';
import './app-production.css';

// Strict route-level code splitting: Admin (with Uppy) is NEVER loaded on public / or /tela.
const GalleryPage = lazy(() => import('./pages/GalleryPage.jsx'));
const WallPage = lazy(() => import('./pages/WallPage.jsx'));
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'));

function currentRoute() {
  return resolveRoute(location.pathname, location.hash);
}

function ProductionApp() {
  const [route, setRoute] = useState(() => currentRoute().route);

  useEffect(() => {
    function sync() {
      const r = currentRoute();
      if (r.canonical && (location.pathname !== r.canonical || location.hash.startsWith('#/'))) {
        history.replaceState(null, '', r.canonical + location.search);
      }
      setRoute(r.route);
    }
    function click(e) {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest?.('a[href]');
      if (!a || a.target || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.search || url.hash || !Object.values(ROUTES).includes(url.pathname)) return;
      e.preventDefault();
      history.pushState(null, '', url.pathname);
      sync();
    }
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    document.addEventListener('click', click);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
      document.removeEventListener('click', click);
    };
  }, []);

  return (
    <Suspense fallback={<div className="loading">Carregando…</div>}>
      {route === 'wall' ? (
        <WallPage />
      ) : route === 'admin' ? (
        <AdminPage />
      ) : route === 'gallery' ? (
        <GalleryPage />
      ) : (
        <div className="empty">
          <h1>Página não encontrada</h1>
          <a href="/">Voltar à galeria</a>
        </div>
      )}
    </Suspense>
  );
}

createRoot(document.getElementById('root')).render(<ProductionApp />);
