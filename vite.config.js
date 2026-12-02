import { defineConfig } from 'vite';

// Relativa sökvägar gör att bygget i dist/ fungerar var det än läggs upp:
// i roten på en domän, i en undermapp (t.ex. GitHub Pages /halltider/) eller på klubbens webbhotell.
export default defineConfig({
  base: './',
});
