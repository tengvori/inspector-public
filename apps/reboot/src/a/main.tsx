import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import './a.css';
import { useRoute } from '../shared/router';
import { Footer, Nav, Page } from './Shell';
import { Home } from './Home';

const Pricing = lazy(() => import('./Pricing'));
const App = lazy(() => import('./App'));

function Root() {
  const route = useRoute();
  if (route.parts[0] === 'app') return <Suspense fallback={<div className="min-h-screen bg-ink" />}><App route={route} /></Suspense>;
  return (
    <>
      <Nav route={route} />
      <Page>
        <Suspense fallback={<div className="min-h-[80vh]" />}>{route.path === '/pricing' ? <Pricing route={route} /> : <Home route={route} />}</Suspense>
      </Page>
      <Footer route={route} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><MotionConfig reducedMotion="user"><Root /></MotionConfig></StrictMode>);
