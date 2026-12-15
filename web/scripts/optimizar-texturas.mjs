// Texturas del visor: de las fuentes JPG (web/texturas, las escriben los scripts textura_*.py del proyecto de Unreal)
// a WebP en public/texturas, cada una al tamaño y calidad que hace falta en pantalla. npm run texturas
// Las normales casi planas (suelo, encimera) bastan a 512 px; la del roble guarda la veta a 1024.
import { readdirSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ORIGEN = fileURLToPath(new URL('../texturas/', import.meta.url));
const DESTINO = fileURLToPath(new URL('../public/texturas/', import.meta.url));
// nombre: [ancho en px, calidad WebP]; las que no están, 1024 a calidad 80
const AJUSTES = {
  nera_nogal_color: [2048, 80],      // el suelo de toda la casa (2,40 m): se ve de cerca en el paseo
  nera_nogal_normal: [512, 85],
  baldosa_terrazo_color: [768, 75],  // terrazas (provisional): se ven sobre todo desde dentro
  baldosa_terrazo_normal: [512, 85],
  roble_cocina_normal: [1024, 85],
  nogal_eket_normal: [512, 85],
  encimera_blanca_color: [1024, 78],
  encimera_blanca_normal: [512, 85],
};
mkdirSync(DESTINO, { recursive: true });
let antes = 0, despues = 0;
for (const f of readdirSync(ORIGEN).filter((x) => x.endsWith('.jpg'))) {
  const nombre = f.replace(/\.jpg$/, '');
  const [ancho, calidad] = AJUSTES[nombre] || [1024, 80];
  const fuente = ORIGEN + f, salida = DESTINO + `${nombre}.webp`;
  const { width } = await sharp(fuente).metadata();
  const info = await sharp(fuente).resize(Math.min(ancho, width)).webp({ quality: calidad, effort: 6 }).toFile(salida);
  antes += statSync(fuente).size; despues += info.size;
  console.log(`${nombre.padEnd(24)} ${String(Math.round(statSync(fuente).size / 1024)).padStart(4)} KB -> ${String(Math.round(info.size / 1024)).padStart(4)} KB (${info.width} px)`);
}
console.log(`Total: ${Math.round(antes / 1024)} KB -> ${Math.round(despues / 1024)} KB`);
