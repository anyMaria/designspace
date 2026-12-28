import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/design/global.css';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { installPageZoomGuard } from '@/app/pageZoomGuard';
import { WebApp } from './WebApp';

const root = document.getElementById('root');
if (!root) throw new Error('#root element is missing from index.html');

installPageZoomGuard();

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <WebApp />
    </ErrorBoundary>
  </StrictMode>,
);
