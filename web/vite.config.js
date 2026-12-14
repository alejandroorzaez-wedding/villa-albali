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
});
