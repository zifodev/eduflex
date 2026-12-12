// Builds public/assets/blob-upload.js (the browser upload helper) from the installed @vercel/blob package.
import path from 'node:path';
import { build } from 'esbuild';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
await build({
  entryPoints: [path.join(root, 'scripts', 'blob-entry.js')],
  outfile: path.join(root, 'public', 'assets', 'blob-upload.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  legalComments: 'none',
  banner: { js: '/* Vercel Blob browser upload helper (@vercel/blob, Apache-2.0 licence), bundled for EduFlex. Exposes window.EduFlexUpload.uploadPresigned. */' },
});
console.log('built: public/assets/blob-upload.js');
