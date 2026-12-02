# Halltider – BYN Basket

Webbapp för att ta fram halltidsschema för Sunderby SK Basket utifrån halltidspolicyn ([docs/halltidspolicy.md](docs/halltidspolicy.md)).

## Kom igång

```bash
npm install
npm run dev      # öppna http://localhost:5173
npm test         # alla tester
npm run build    # statisk sajt i dist/
```

## Arbetsflöde

1. **Lag** och **Hallar & tider**: lägg in säsongens lag (födelseår, truppstorlek, styrelsebeslut), hallarnas tillgängliga tider, matchtider och öppen verksamhet.
2. **Schema → Generera**: appen tar fram varianter enligt policyn. Välj den bästa.
3. **Byten**: klicka på ett pass och sedan på en tom ruta (flytta) eller ett annat pass (byta). Ändrade pass låses och ligger kvar när man genererar om.
4. **Exportera JSON** för att spara arbetet, t.ex. till nästa säsong. **Importera JSON** för att fortsätta. Appen sparar även automatiskt i webbläsaren.
5. **Ladda ned schema (PDF)** och **Policy → Ladda ned policy (PDF)** eller **Skriv ut**.

## Struktur

- `policy/policy.json`: policyns regler i maskinläsbar form. Ett test kontrollerar att den stämmer med policytexten.
- `data/sasong-2026-2027.json`: grunddata.
- `src/core/`: datamodell, generator, validering och manuella ändringar, utan DOM.
- `src/pdf/`: PDF-export.
- `src/ui/`: gränssnittet.
- `docs/`: policy, beslutslogg, appplan och kontrakt mellan modulerna.
