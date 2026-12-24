import { build } from 'esbuild'
await build({
  entryPoints: ['model-source.mjs'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: 'dist/claude.mjs',
  banner: {
    js: 'import{createRequire as makeRequire}from"node:module";const require=makeRequire(import.meta.url);',
  },
})
