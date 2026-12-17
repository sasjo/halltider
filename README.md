# Halltider – BYN Basket

Webbapp för att ta fram halltidsschema för Sunderby SK Basket utifrån halltidspolicyn ([docs/halltidspolicy.md](docs/halltidspolicy.md)). Detaljer och undantag finns i bilagan ([docs/fordelningsregler.md](docs/fordelningsregler.md)).

## Kom igång

```bash
npm install
npm run dev      # öppna http://localhost:5173
npm test         # alla tester
npm run build    # statisk sajt i dist/
```

## Publicera

Appen är helt statisk och behöver ingen server eller container. `npm run build` ger en färdig sajt i `dist/` som kan läggas var som helst, även i en undermapp, eftersom sökvägarna är relativa (`base: './'` i `vite.config.js`). Den fungerar däremot inte om man öppnar `index.html` direkt från disken (file://).

**GitHub Pages:** `.github/workflows/deploy-pages.yml` kör testerna, bygger och publicerar vid varje push till `main`.

1. Skapa ett repo på GitHub och pusha (`git remote add origin …` och sedan `git push -u origin main`).
2. Gå till Settings → Pages och välj Source: **GitHub Actions**.
3. Appen hamnar på `https://<konto>.github.io/<repo>/`.

Tänk på att:

- arbetet sparas i varje användares webbläsare, så arbetsgruppen delar sitt arbete genom att exportera och importera JSON-filer.
- policyutkastet blir läsbart för alla som har länken.

## Arbetsflöde

1. **Lag** och **Hallar & tider**: lägg in säsongens lag (födelseår, truppstorlek, styrelsebeslut), hallarnas tillgängliga tider, matchtider och öppen verksamhet.
2. **Schema → 1. Grundschema**: appen tar fram varianter med bara policytider och öppen verksamhet. Välj den bästa, justera vid behov och klicka på **Lås grundschemat**.
3. **Schema → 2. Extratider**: låt appen föreslå extratider enligt turordningen, eller klicka på en tom ruta och lägg till för hand. Grundschemat flyttas inte. Under schemat syns i vilken ordning extratiderna delades ut och vad som ändrats sedan låsningen.
4. **Byten**: klicka på ett pass och sedan på en tom ruta (flytta) eller ett annat pass (byta). Ändrade pass låses och ligger kvar när man genererar om.
   - **Lägg till pass**: klicka på en tom ruta när inget pass är markerat och fyll i lag, längd, plan och typ.
   - **Flytta**: dra ett pass till en ledig plats. Släpps det på ett annat pass startar bytet.
   - **Ändra längd**: dra i ett passs nederkant, eller använd "−30 min" / "+30 min" i fältet för markerat pass.
   - **Halvplan eller helplan**: markera ett pass i en hall med två planhalvor och välj "Gör till helplan", "Halva A" eller "Halva B".
5. **Exportera JSON** för att spara arbetet, t.ex. till nästa säsong. **Importera JSON** för att fortsätta. Appen sparar även automatiskt i webbläsaren.
6. **Ladda ned schema (PDF)** och **Policy → Ladda ned policy (PDF)**, med eller utan bilagan, eller **Skriv ut**.

## Struktur

- `policy/policy.json`: policyns regler i maskinläsbar form. Ett test kontrollerar att den stämmer med policyn och bilagan.
- `data/sasong-2026-2027.json`: grunddata.
- `src/core/`: datamodell, generator, validering och manuella ändringar, utan DOM.
- `src/pdf/`: PDF-export.
- `src/ui/`: gränssnittet.
- `docs/`: policy, bilaga med fördelningsregler, beslutslogg, appplan och kontrakt mellan modulerna.
