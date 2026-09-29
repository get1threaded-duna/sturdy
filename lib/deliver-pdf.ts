/**
 * Hand a generated PDF to the person who asked for it.
 *
 * `window.open(URL.createObjectURL(blob))` fails on mobile Chrome with
 * "Chrome cannot handle this link" — a new tab has no handler for the blob:
 * scheme. That is the whole point of failure for a contractor standing in
 * someone's living room, which is where this button is actually pressed.
 *
 * Order matters:
 *
 *  1. The SHARE SHEET, when the device offers it. A Builder doesn't want a file
 *     in a downloads folder — they want it in the customer's text thread. This
 *     is the mobile-native answer and it lands the estimate where the job is.
 *  2. A DOWNLOAD LINK otherwise. An anchor with `download` works on desktop
 *     browsers where the share sheet doesn't exist.
 *
 * Must be called from a user gesture: browsers only permit navigator.share
 * during one, so the caller has to reach here from the click without awaiting
 * anything slow first.
 *
 * The object URL is revoked either way — the old code leaked one per send.
 */
export async function deliverPdf(blob: Blob, filename: string, title: string): Promise<void> {
  const file = new File([blob], filename, { type: 'application/pdf' });

  // canShare with files is the honest capability check; navigator.share alone
  // exists on devices that cannot take a file attachment.
  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (error) {
      // AbortError means they closed the sheet deliberately — not a failure,
      // and re-triggering a download after they backed out would be rude.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      // Anything else: fall through to the download.
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Long enough for the browser to start the download, then reclaimed.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** `Estimate-2026-08-17-Dana-Whitfield.pdf` — findable later in a phone's files. */
export function pdfFilename(docType: 'estimate' | 'invoice', customerName: string): string {
  const date = new Date().toISOString().slice(0, 10);
  const who = customerName
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const label = docType === 'invoice' ? 'Invoice' : 'Estimate';
  return who ? `${label}-${date}-${who}.pdf` : `${label}-${date}.pdf`;
}
