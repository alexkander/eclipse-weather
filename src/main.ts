import './style.css';
import { startAnalytics } from './analytics';
import { App } from './ui/app';

function showFatal(message: string): void {
  const status = document.getElementById('status');
  if (!status) return;
  status.textContent = message;
  status.className = 'status error';
}

addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  showFatal(`Something went wrong: ${reason instanceof Error ? reason.message : String(reason)}`);
});

startAnalytics();

App.start().catch((error: unknown) => {
  showFatal(`The app failed to start: ${error instanceof Error ? error.message : String(error)}`);
  throw error;
});
