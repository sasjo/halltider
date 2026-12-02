# Halltidsappen – plan

## Arkitektur

- **Node + Vite**, en statisk webbapp utan server och databas. Kan köras lokalt (`npm run dev`) eller publiceras på t.ex. GitHub Pages.
- **`src/core/`** innehåller ren JS-logik utan DOM: datamodell, validering och schemagenerator. Den byggs testdrivet med Vitest.
- **`src/ui/`** är ett tunt gränssnitt i vanilla JS: formulär för lag, hallar och tillgängliga tider, en schemavy och knappar.
- **`policy/policy.json`** är en enda källa för policyns siffror (antal träningar, hall, plan, tidsfönster och prioritet per åldersgrupp). Appen läser sina standardvärden därifrån, och ett test kontrollerar att `docs/halltidspolicy.md` innehåller samma siffror.

## Datafil (JSON, import/export, autosparas i localStorage)

```jsonc
{
  "version": 1,
  "season": "2026/2027",
  "policy": { /* kopia av policy.json, kan justeras */ },
  "halls": [
    { "id": "sundis", "name": "Sundis", "halves": 2, "slotMinutes": 30,
      "availability": [{ "day": "mon", "from": "16:00", "to": "22:00" }] },
    { "id": "sunderbyskolan", "halves": 1, "slotMinutes": 30, "availability": [] }
  ],
  "lockedBookings": [{ "hall": "sundis", "day": "sat", "from": "10:00", "to": "19:00", "label": "Matchtid", "court": "full" }],
  "teams": [
    { "id": "F11/12", "gender": "F", "birthYears": [2011, 2012], "squadSize": 14,
      "override": { "sessions": 4 } }
  ],
  "schedule": [{ "team": "F11/12", "hall": "sundis", "day": "mon", "from": "21:00", "to": "22:00", "court": "full", "locked": false }]
}
```

Åldersgruppen räknas fram ur `birthYears` och säsongen, så laget flyttas upp automatiskt nästa säsong.

## Generatorn

1. Hårda krav: hallens tillgänglighet, kapacitet (2 halvplaner eller 1 helplan), tidsfönster per åldersgrupp, rätt till helplan, max 1 träning per lag och dag, och låsta tider (inklusive manuellt låsta lagtider).
2. Tilldelningen följer policyns prioritetsordning (avsnitt 3), runda för runda.
3. Inom en runda finns ofta flera giltiga platser. Där väljer generatorn slumpmässigt med ett seed. Varje variant får en poäng utifrån önskemålen (block, kön per dag, inte dagar i rad) och avvikelser från policy. Appen visar de N bästa varianterna, och samma seed ger alltid samma schema.
4. Resultatet redovisar per lag hur policyn uppfylls: uppfyller, saknar X tider eller har X extratider.

## Export

- **Schema som PDF:** veckoraster per hall (A4 liggande) plus en tabell över lagen och hur de uppfyller policyn. Görs med jsPDF + autotable i webbläsaren.
- **Policy som PDF:** `halltidspolicy.md` görs om till HTML och sedan till PDF.

## Manuella ändringar

Man klickar för att flytta eller byta, utan dra-och-släpp. Ett klick på ett pass och ett klick på en annan ruta flyttar passet, och ligger det ett annat lag där byter de två lagen tid. Ändrade pass låses, så de ligger kvar när man genererar om. Byten loggas i `swaps`. Varningar visas direkt när en ändring bryter mot policyn. Dra-och-släpp kan läggas till senare.

Se `kontrakt.md` för gränssnitten mellan modulerna.

## Arbetsuppdelning

| Del | Session | Modell |
|---|---|---|
| Datamodell, policy.json, grunddata 2026/27 | här | – |
| Generator (TDD) | egen session | Opus |
| UI: formulär, schemavy, JSON-import/export, localStorage | egen session | Sonnet |
| PDF-export av schema och policy | egen session | Sonnet / Haiku |
