import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Huella del modelo: va en la URL del GLB (?v=...) para que el navegador no use una copia vieja tras exportar de nuevo
const glb = new URL('./public/modelo/villa_albali.glb', import.meta.url);
const VERSION_MODELO = existsSync(glb) ? createHash('sha1').update(readFileSync(glb)).digest('hex').slice(0, 10) : 'dev';

export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __VERSION_MODELO__: JSON.stringify(VERSION_MODELO) },
  server: { port: 5181 },
  // Las librerías (three, react, drei) en un archivo aparte: cambian poco, y así al volver a entrar tras publicar
  // el navegador solo baja el código del visor (unos 30 KB) y no todo (casi 400 KB)
  build: { rollupOptions: { output: { manualChunks: (id) => (id.includes('node_modules') ? 'librerias' : undefined) } } },
});
