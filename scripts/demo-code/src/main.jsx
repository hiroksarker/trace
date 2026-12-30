import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { ShopProvider } from './lib/shop';
import './style.css';

createRoot(document.getElementById('root')).render(<BrowserRouter><ShopProvider><App /></ShopProvider></BrowserRouter>);
