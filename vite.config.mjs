import {defineConfig} from 'vite';
import {renderPreview} from './site/build.mjs';
import {adminContent} from './site/admin.mjs';

export default defineConfig({
  base: './',
  publicDir: false,
  build: {rollupOptions: {input: {dashboard:'index.html', admin:'admin/index.html', signin:'sign-in/index.html'}}},
  plugins: [{
    name: 'crewward-static-pages',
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
