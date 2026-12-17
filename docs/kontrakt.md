# Kontrakt mellan modulerna

Datamodellen beskrivs i `src/core/model.js`, och policyn ligger i `policy/policy.json`. Varje modul äger sina egna filer och importerar bara de exporter som anges här.

## `src/core/generator.js` (+ `src/core/validate.js`)

```js
// Steg 1: genererar grundschemat enligt policyn (avsnitt 3 i fordelningsregler.md): bara policytider och öppen verksamhet.
// Låsta pass i state.schedule (locked: true) och state.lockedBookings behålls orörda.
// Samma seed ger alltid samma resultat.
generate(state, { seed: number }) => {
  seed,
  schedule: Entry[],   // komplett schema, inklusive behållna låsta pass
  report: TeamReport[],
  score: number,        // högre = bättre (önskemålen i avsnitt 3)
  unplaced: { teamId, reason }[],
}

// Steg 2: föreslår extratider ovanpå state.schedule. Inga befintliga pass flyttas eller ändras;
// bara tidigare, olåsta extratider ersätts. Varje extratid får source: 'extra' och turn (ordningen de delades ut i).
suggestExtras(state, { seed: number }) => Result

// Flera varianter, sorterade med bäst poäng först.
generateVariants(state, { count: number, baseSeed?: number }) => Result[]
suggestExtraVariants(state, { count: number, baseSeed?: number }) => Result[]

// Kontrollerar ett schema mot hårda krav och policy. Används efter manuella ändringar.
validate(state, schedule) => Violation[]
// Violation = { entryId?: string, teamId?: string, severity: 'error'|'warning', code: string, message: string (svenska) }
// error: krock (två pass på samma halvplan), utanför hallens tider, mer än 1 träning/dag (pass direkt efter varandra i samma hall räknas som en träning).
// warning: avvikelse från policyn (fel tidsfönster, helgtid, för många pass 16–17 i åk 4–6, dagar i rad, för få pass ...).

// Policyuppfyllelse per lag.
teamReport(state, schedule) => TeamReport[]
// TeamReport = { teamId, groupId, required, policySessions, extraSessions, fullCourt: boolean, status: 'ok'|'missing'|'extra', message }
```

## `src/core/edit.js`

Manuella ändringar: klicka för att flytta eller byta, utan dra-och-släpp. Alla funktioner är rena och returnerar ett nytt state.

```js
moveEntry(state, entryId, { hall, day, from, half }) => state   // markerar passet locked + manual
swapEntries(state, entryIdA, entryIdB, note?) => state            // byter plats, båda locked + manual, loggas i state.swaps
removeEntry(state, entryId) => state
addEntry(state, entry) => state
toggleLock(state, entryId) => state
lockBase(state, now?) => state          // låser grundschemat och sparar en kopia i state.base = { lockedAt, schedule }
unlockBase(state) => state
clearExtraSuggestions(state) => state   // tar bort olåsta extratider
```

## `src/core/history.js`

När tiderna delades ut, som svenska texter till UI och PDF: `listExtras(state)`, `changesSinceBase(state)` och `sourceText(entry)`.

## `src/pdf/schedulePdf.js` och `src/pdf/policyPdf.js`

```js
buildSchedulePdf(state, { report? }) => jsPDF   // A4 liggande: ett veckoraster per hall, tabell med policyuppfyllelse och lista över byten
buildPolicyPdf(markdown: string) => jsPDF
```

UI:t anropar `doc.save('halltider-2026-2027.pdf')`.

## `src/ui/`

Vite-app med `index.html` i roten och vanilla JS (inget ramverk).

- **Lag:** lägga till, ändra och ta bort lag samt redigera alla fält (truppstorlek, sessions, avstår, tackar nej till extratider, extra i Sunderbyskolan).
- **Hallar:** tillgängliga tider per hall och dag (t.ex. måndag 16:00–22:00), låsta bokningar och öppen verksamhet.
- **Schema:** veckoraster per hall i 30-minutersrader med två kolumner per dag i Sundis. Visar policyrapport och valideringsvarningar.
- **Knappar:** generera N varianter och bläddra mellan dem, importera och exportera JSON, PDF för schema och PDF för policy.
- **Autosparning** i localStorage. Knappen "Återställ grunddata" laddar `data/sasong-2026-2027.json`.
