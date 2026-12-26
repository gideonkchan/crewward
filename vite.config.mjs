import {readFileSync} from 'node:fs';
import {defineConfig} from 'vite';
import {renderPreview} from './site/build.mjs';
import {adminContent} from './site/admin.mjs';

export default defineConfig({
  base: './',
  publicDir: false,
  build: {rollupOptions: {input: {dashboard:'index.html', admin:'admin/index.html', signin:'sign-in/index.html'}}},
  plugins: [{
    name: 'crewward-static-pages',
    generateBundle() {
      this.emitFile({type:'asset',fileName:'midas-crewward-receiver.html',
        source:readFileSync(new URL('./site/midas-crewward-receiver.html',import.meta.url))});
      // Preserve the receiver's exact hash-pinned bytes and SRI; no Vite transformation.
      this.emitFile({type:'asset',fileName:'assets/midas-crewward-receiver-Tbu8EV8R.js',
        source:readFileSync(new URL('./site/midas-crewward-receiver-Tbu8EV8R.js',import.meta.url))});
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        return context.filename.endsWith('/admin/index.html') || context.filename.endsWith('/sign-in/index.html')
          ? html.replace('<!-- crew-admin -->', adminContent('../'))
          : renderPreview();
      }
    }
  }]
});
