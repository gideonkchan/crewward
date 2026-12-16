import {readFileSync} from 'node:fs';
import {defineConfig} from 'vite';
import {adminDocument, privateSignInUrl} from './site/admin.mjs';
import {renderPreview} from './site/build.mjs';

const publicConfig = JSON.parse(readFileSync(new URL('./site/public-workspace.json', import.meta.url), 'utf8'));
const signInUrl = privateSignInUrl(process.env.CREWWARD_PUBLIC_WORKSPACE_ORIGIN ?? publicConfig.origin ?? '');

export default defineConfig({
  base: './',
  // Never copy arbitrary files into the public-capable sample build.
  publicDir: false,
  plugins: [{
    name: 'crewward-synthetic-preview',
    transformIndexHtml: {
      order: 'pre',
      handler: () => renderPreview(signInUrl)
    },
    generateBundle() {
      for (const route of ['admin', 'sign-in']) {
        this.emitFile({type: 'asset', fileName: route + '/index.html', source: adminDocument(signInUrl)});
      }
    }
  }]
});
