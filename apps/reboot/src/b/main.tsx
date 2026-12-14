import { StrictMode, Suspense, lazy, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import './b.css';
import { useRoute } from '../shared/router';
import { Footer, Nav, Palette, usePaletteHotkey, useTheme } from './Shell';
import { Home } from './Home';

const Pricing = lazy(() => import('./Pricing'));
const App = lazy(() => import('./App'));

function Site() {
  const route = useRoute();
  const theme = useTheme();
  const [pal, setPal] = useState(false);
  usePaletteHotkey(setPal);
  if (route.parts[0] === 'app') return <Suspense fallback={<div className="min-h-screen" />}><App route={route} /></Suspense>;
  return (
    <>
      <Nav route={route} theme={theme} openPalette={() => setPal(true)} />
      <main id="main" tabIndex={-1} className="outline-none">
        <Suspense fallback={<div className="min-h-[80vh]" />}>{route.path === '/pricing' ? <Pricing route={route} /> : <Home route={route} />}</Suspense>
      </main>
      <Footer lang={route.lang} />
      <Palette open={pal} close={() => setPal(false)} lang={route.lang} theme={theme} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><MotionConfig reducedMotion="user"><Site /></MotionConfig></StrictMode>);
