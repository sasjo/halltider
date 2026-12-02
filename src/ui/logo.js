import logoUrl from '../assets/byn-basket-logo-400.png';

let cached = null;

/** Hämtar loggan som data-URL (för PDF-export). Returnerar undefined om den inte kan laddas. */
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
