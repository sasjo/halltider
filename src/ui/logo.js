import logoUrl from '../assets/byn-basket-logo-400.png';

let cached = null;

/** Fetches the logo as a data URL (for PDF export). Returns undefined if it cannot be loaded. */
export function loadLogoDataUrl() {
  cached ||= fetch(logoUrl)
    .then((r) => r.blob())
    .then((blob) => new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    }))
    .catch(() => { cached = null; return undefined; });
  return cached;
}

export { logoUrl };
