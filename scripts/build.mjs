import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: [path.join(root, 'client', 'app.js')],
  bundle: true,
  format: 'iife',
  outfile: path.join(root, 'public', 'app.js'),
  target: ['safari15', 'chrome90', 'firefox90'],
  minify: !watch,
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'info'
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('Watching client/ for changes…');
} else {
  await esbuild.build(options);
  console.log('Built public/app.js');
}
