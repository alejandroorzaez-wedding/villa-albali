// Copia el modelo exportado desde Blender (scripts/02_exportar.py) a public/modelo
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
const ORIGEN = 'C:/Users/aleja/OneDrive/Documentos/Villa Albali/exports';
const DESTINO = new URL('../public/modelo/', import.meta.url);
mkdirSync(DESTINO, { recursive: true });
for (const f of ['web/villa_albali.glb', 'estancias.json']) {
  const o = `${ORIGEN}/${f}`;
  if (!existsSync(o)) { console.warn('No existe', o, '(se usa la copia anterior)'); continue; }
  copyFileSync(o, new URL(f.split('/').pop(), DESTINO));
  console.log('Copiado', f);
}
