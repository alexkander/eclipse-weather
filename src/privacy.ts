import './style.css';
import { analyticsOptedOut, privacySignal, setAnalyticsOptOut, startAnalytics } from './analytics';
import { deleteAllLocalData } from './store/db';

const DELETED_FLAG = 'eclipse-weather.deleted';

function applySystemTheme(): void {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.resolvedTheme = dark ? 'dark' : 'light';
}

function setUpOptOut(): void {
  const button = document.getElementById('analytics-opt-out') as HTMLButtonElement;
  const status = document.getElementById('analytics-status')!;
  const render = () => {
    const optedOut = analyticsOptedOut();
    button.textContent = optedOut ? 'Opt back in to analytics' : 'Opt out of analytics';
    const notes = [
      ...(optedOut ? ['You have opted out of analytics in this browser.'] : []),
      ...(privacySignal() ? ['Your browser sends Do Not Track or Global Privacy Control, so analytics does not load.'] : []),
    ];
    status.textContent = notes.join(' ');
  };
  button.hidden = false;
  button.addEventListener('click', () => {
    if (!setAnalyticsOptOut(!analyticsOptedOut())) {
      status.textContent = 'Your browser blocks storage, so this choice cannot be saved.';
      return;
    }
    render();
  });
  render();
}

function setUpDelete(): void {
  const button = document.getElementById('delete-data') as HTMLButtonElement;
  const status = document.getElementById('delete-status')!;
  const container = document.getElementById('delete-local-data')!;
  try {
    if (sessionStorage.getItem(DELETED_FLAG)) {
      sessionStorage.removeItem(DELETED_FLAG);
      status.textContent = 'All local data of this app was deleted.';
    }
  } catch {
    status.textContent = '';
  }
  button.hidden = false;
  button.addEventListener('click', () => {
    button.hidden = true;
    const yes = Object.assign(document.createElement('button'), { type: 'button', className: 'danger', textContent: 'Yes, delete' });
    const no = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Cancel' });
    const question = Object.assign(document.createElement('span'), {
      textContent: 'Delete every session, pin and stored forecast in this browser? This cannot be undone. ',
    });
    const confirmRow = Object.assign(document.createElement('div'), { className: 'policy-confirm' });
    confirmRow.append(question, yes, no);
    container.insertBefore(confirmRow, status);
    no.focus();
    no.addEventListener('click', () => {
      confirmRow.remove();
      button.hidden = false;
      button.focus();
    });
    yes.addEventListener('click', () => {
      yes.disabled = true;
      no.disabled = true;
      deleteAllLocalData()
        .then(() => {
          try {
            sessionStorage.setItem(DELETED_FLAG, '1');
          } catch {
            status.textContent = 'All local data of this app was deleted.';
          }
          location.reload();
        })
        .catch((error: unknown) => {
          confirmRow.remove();
          button.hidden = false;
          status.textContent = `Could not delete the data: ${error instanceof Error ? error.message : String(error)}`;
        });
    });
  });
}

applySystemTheme();
setUpOptOut();
setUpDelete();
startAnalytics();
