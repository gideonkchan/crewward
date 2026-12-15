import {defineConfig} from 'vite';
import {renderPreview} from './site/build.mjs';

export default defineConfig({
  base: './',
  // Never copy arbitrary files into the public-capable sample build.
  publicDir: false,
  plugins: [{
    name: 'crewward-synthetic-preview',
    transformIndexHtml: {
      order: 'pre',
      handler: renderPreview
    }
  }]
});
