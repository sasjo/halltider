# CLAUDE.md

Hall-time scheduler for Sunderby SK Basket (BYN Basket): a static Vite + vanilla JS app that generates hall schedules from the hall-time policy. See README.md for usage and structure.

## Language

- **Code is in English:** comments, JSDoc, identifiers, test names (`describe`/`it`/`test`), workflow names and other config.
- **Everything users see is in Swedish:** UI text, dialogs, warnings, PDF content, the policy (`docs/halltidspolicy.md`) and its appendix (`docs/fordelningsregler.md`), README and the other docs in `docs/`.
- Keys in the saved JSON format (`data/*.json`, `policy/policy.json`, exported state) are a file format. Don't rename them without a migration in `normalizeState`.
- Talk to the user in Swedish.

## Commits

- Follow [Conventional Commits](https://www.conventionalcommits.org/), in English: `type(scope): summary`.
- Types: `feat`, `fix`, `docs`, `refactor`, `test`, `build`, `ci`, `chore`.
- Common scopes: `policy` (docs/halltidspolicy.md, docs/fordelningsregler.md), `ui`, `pdf`, `generator`, `data` (seed data).
- Imperative mood, lowercase summary, no trailing period. Add a body when the why isn't obvious.

## Working

- TDD: write or update a test in `test/` first. `npm test` must pass before committing.
- Keep `src/core` free of DOM code. `policy/policy.json` must stay consistent with `docs/halltidspolicy.md` and `docs/fordelningsregler.md`, and `test/policy-consistency.test.js` checks that.
- The policy is short and says what teams are entitled to. Details and exceptions go in the appendix, and each rule is stated in full in only one of them.
- Pushing to `main` deploys to GitHub Pages (`.github/workflows/deploy-pages.yml`), so run `npm test` and `npm run build` first.
- For larger tasks, use subagents on cheaper models (Sonnet for UI/PDF work, Opus for the generator) on disjoint files.
