import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { resetOpeningDefaults } from './components/Place.tsx';

resetOpeningDefaults(); // before the app reads what's saved

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
