import { defineConfig } from 'vite';

// Relative paths make the build in dist/ work wherever it is hosted:
// at the root of a domain, in a subfolder (e.g. GitHub Pages /halltider/) or on the club's web host.
export default defineConfig({
  base: './',
});
