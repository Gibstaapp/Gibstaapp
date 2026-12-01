import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { resetOpeningDefaults } from './components/Place.tsx';
import { ensureHoursLibrary } from '../../server/src/hours.ts';

resetOpeningDefaults(); // before the app reads what's saved
ensureHoursLibrary().catch(() => {}); // start the big opening-hours file early; the pages that need it wait for it

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
