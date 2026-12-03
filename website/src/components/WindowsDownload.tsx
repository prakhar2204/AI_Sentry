'use client';

import { useRef, useState, type MouseEvent } from 'react';
import { latestWindowsInstaller, LATEST_RELEASE } from '@/lib/releases';
import s from '@/app/download/download.module.css';

export function WindowsDownload() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function download(event: MouseEvent<HTMLAnchorElement>) {
    // Preserve open-in-new-tab and the usable no-JavaScript GitHub fallback.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('Finding the latest Windows installer…');
    try {
      const url = await latestWindowsInstaller();
      window.location.assign(url);
      setMessage('Download requested. If it does not start, open the latest release below.');
    } catch {
      setMessage('The download could not be checked. Retry or download from the latest GitHub release below.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <>
    <a href={LATEST_RELEASE} onClick={download} data-download-platform="windows"
      className={s.downloadBtn} aria-disabled={busy} aria-busy={busy}>
      {busy ? 'Finding installer…' : '↓ Download for Windows'}
    </a>
    <p role="status" aria-live="polite" className={s.downloadStatus}>{message}</p>
    {message && !busy && <div className={s.mirrorLink}>
      <a href={LATEST_RELEASE}>Open latest release on GitHub ↗</a>
    </div>}
  </>;
}
