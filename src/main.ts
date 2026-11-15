import './style.css';
import { App } from './ui/app';

App.start().catch((error: unknown) => {
  const status = document.getElementById('status');
  if (status) {
    status.textContent = `The app failed to start: ${error instanceof Error ? error.message : String(error)}`;
    status.className = 'status error';
  }
  throw error;
});
