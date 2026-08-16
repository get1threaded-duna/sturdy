'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Refresh the lead while its analysis is running.
 *
 * The page is server-rendered once and never told when the read finishes, so
 * "Reading photos now…" stayed on screen long after the analysis had completed
 * — indistinguishable from a hang. A Builder waiting on a number has no way to
 * know whether to keep waiting or reload.
 *
 * router.refresh() re-runs the Server Component and swaps in new data without a
 * full page load, so nothing typed on the page is lost. Mounted only while the
 * status is 'analyzing', so it stops polling the moment the answer arrives.
 */

const POLL_MS = 4000;
// A real read is seconds to tens of seconds. Past this, stop polling and say
// so, rather than spinning forever against work that has probably died.
const GIVE_UP_MS = 3 * 60 * 1000;

export function AnalysisPoller() {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > GIVE_UP_MS) {
        setGaveUp(true);
        clearInterval(timer);
        return;
      }
      router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [router]);

  if (gaveUp) {
    return (
      <p style={{ fontSize: 11, color: '#D9A24A', margin: '10px 0 0', lineHeight: 1.6 }}>
        This is taking longer than usual. Reload the page — if it still says it&apos;s
        reading, the run stalled and you can start it again in a few minutes.
      </p>
    );
  }

  return (
    <p style={{ fontSize: 11, color: '#4A90D9', margin: '10px 0 0' }}>
      Reading photos now… this page updates itself.
    </p>
  );
}
