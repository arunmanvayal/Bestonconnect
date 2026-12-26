import { renderToStaticMarkup } from 'react-dom/server';
import { InvoiceSheet } from '@/components/InvoiceSheet';
import { offlinePrintData, type OfflineReceipt } from './offline-sales';
export async function preloadOfflinePrint() { /* Importing this module preloads the shared invoice sheet. */ }
export function printOfflineReceipt(receipt: OfflineReceipt) {
  const popup = window.open('', '_blank');
  if (!popup) throw new Error('Allow pop-ups to print the offline receipt');
  // Inline already-loaded rules: a new window must not fetch styles while offline.
  const rules = [...document.styleSheets].flatMap(sheet => {
    try { return [...sheet.cssRules].map(rule => rule.cssText); }
    catch { return []; } // Cross-origin font CSS is optional; the local layout is not.
  }).join('\n');
  const css = `<style>${rules.replace(/<\/style/gi, '<\\/style')}</style>`;
  const html = renderToStaticMarkup(<InvoiceSheet data={offlinePrintData(receipt)} company={receipt.company} />);
  popup.document.open();
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Offline receipt</title>${css}</head><body>${html}</body></html>`);
  popup.document.close();
  void Promise.all([...popup.document.images].map(img => img.decode().catch(() => {}))).then(() => popup.document.fonts.ready).then(() => { popup.focus(); popup.print(); });
}
