import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './style.css';
import './design.css';
import './servers.css';
import './execution.css';
import './workspaces.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
