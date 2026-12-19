import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/500.css';
import '@fontsource/vazirmatn/600.css';
import '@fontsource/vazirmatn/700.css';
import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const PrototypeApp = lazy(() => import('./prototype/PrototypeApp.tsx'));

function isPrototypeRoute(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('prototype') === '1' || window.location.hash.startsWith('#/prototype');
}

const root = createRoot(document.getElementById('root')!);

if (isPrototypeRoute()) {
  root.render(
    <Suspense
      fallback={
        <div
          dir="rtl"
          className="min-h-screen spatial-backdrop flex items-center justify-center text-sm text-[var(--text-secondary)]"
        >
          در حال بارگذاری نسخه نمایشی تعاملی بریس...
        </div>
      }
    >
      <PrototypeApp />
    </Suspense>
  );
} else {
  root.render(<App />);
}
