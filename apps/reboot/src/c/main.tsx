import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import './c.css';
import { useRoute } from '../shared/router';
import { Colophon, Masthead } from './Shell';
import { Home } from './Home';

const Pricing = lazy(() => import('./Pricing'));
const App = lazy(() => import('./App'));

function Site() {
  const route = useRoute();
  if (route.parts[0] === 'app') return <Suspense fallback={<div className="min-h-screen" />}><App route={route} /></Suspense>;
  return (
    <>
      <Masthead route={route} />
      <main id="main" tabIndex={-1} className="outline-none">
        <Suspense fallback={<div className="min-h-[80vh]" />}>{route.path === '/pricing' ? <Pricing route={route} /> : <Home route={route} />}</Suspense>
      </main>
      <Colophon lang={route.lang} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><MotionConfig reducedMotion="user"><Site /></MotionConfig></StrictMode>);
