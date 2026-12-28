import {defineConfig} from 'vite';

// Build only the separately hosted, Cloudflare Access-protected owner workspace.
// Worker serves /admin from dist-standalone/standalone/index.html and /assets/
// from the same output root. The normal Midas static build remains unchanged.
export default defineConfig({
  base:'/',
  publicDir:false,
  build:{outDir:'dist-standalone',rollupOptions:{input:'standalone/index.html'}}
});
