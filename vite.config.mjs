import {defineConfig} from 'vite';
import {renderPreview} from './site/build.mjs';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'crewward-synthetic-preview',
    transformIndexHtml: {
      order: 'pre',
      handler: renderPreview
    }
  }]
});
