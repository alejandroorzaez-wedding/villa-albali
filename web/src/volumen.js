import * as THREE from 'three';

// Sombra suave en rincones (oclusión ambiental): dentro de la casa, con todo blanco y luz repartida, las esquinas no se
// distinguían. Se calcula una rejilla 3D con la distancia de cada punto a la superficie más cercana (paredes, techo, suelo y
// muebles). Al pintar, cada punto mira qué hay a unos centímetros por delante: en mitad de una pared, nada; en una esquina, la
// pared de al lado, y cuanto más cerca está, más se oscurece. No cuesta casi nada por fotograma, también en el móvil.
const C = 0.08;        // lado de la celda (m)
const LEJOS = 0.8;     // distancia máxima que se guarda
const NO = /^(Entorno|Contexto_|Puerta_cocina_vidrio|Ventanas_vidrio|Terraza_barandilla|Salon_visillos|Salon_lamparas|Mecanismos_|Rodapie|Cocina_downlights|Puertas_herrajes|Forjado_suelo)|tiradores/;

const vacia = () => { const t = new THREE.Data3DTexture(new Uint8Array([255]), 1, 1, 1); t.format = THREE.RedFormat; t.needsUpdate = true; return t; };
export const VOL = {
  uVolTex: { value: vacia() },
  uVolMin: { value: new THREE.Vector3() },
  uVolTam: { value: new THREE.Vector3(1, 1, 1) },
  uVolFuerza: { value: 0 },
};
export const VOL_GLSL = [
  'uniform highp sampler3D uVolTex; uniform vec3 uVolMin; uniform vec3 uVolTam; uniform float uVolFuerza;',
  `float volTapado(vec3 p, vec3 n, float h) { float d = texture(uVolTex, (p + n * h - uVolMin) / uVolTam).r * ${LEJOS.toFixed(2)}; return clamp((h - 0.05 - d) / (h - 0.05), 0.0, 1.0); }`,
  'vec3 volSombra(vec3 p, vec3 n) {',
  '  if (uVolFuerza <= 0.0) return vec3(1.0);',
  '  float t = 0.3 * volTapado(p, n, 0.14) + 0.4 * volTapado(p, n, 0.28) + 0.3 * volTapado(p, n, 0.5);',
  '  return mix(vec3(1.0), vec3(0.55, 0.515, 0.48), clamp(t, 0.0, 1.0) * uVolFuerza);',   // sombra cálida, no gris
  '}'].join('\n');

export function calcularVolumen(raiz, visible) {
  const mallas = []; const caja = new THREE.Box3(); const b = new THREE.Box3();
  raiz.updateWorldMatrix(true, true);
  raiz.traverse((o) => {
    if (!o.isMesh || o.userData.ayuda || NO.test(o.name) || !visible(o)) return;
    mallas.push(o); caja.union(b.setFromObject(o));
  });
  if (!mallas.length) return;
  caja.expandByScalar(C * 2);
  const t = caja.getSize(new THREE.Vector3());
  const nx = Math.ceil(t.x / C); const ny = Math.ceil(t.y / C); const nz = Math.ceil(t.z / C);
  const { x: x0, y: y0, z: z0 } = caja.min;
  const sx = 1; const sy = nx; const sz = nx * ny; const n = sz * nz;
  const d = new Uint16Array(n).fill(60000);
  // superficies: cada triángulo, salpicado de puntos a media celda
  const v = new THREE.Vector3();
  for (const o of mallas) {
    const p = o.geometry.attributes.position; const idx = o.geometry.index; const w = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).toArray(w, i * 3);
    const nt = (idx ? idx.count : p.count) / 3;
    for (let k = 0; k < nt; k++) {
      const [i, j, l] = [0, 1, 2].map((q) => 3 * (idx ? idx.getX(k * 3 + q) : k * 3 + q));
      const ux = w[j] - w[i]; const uy = w[j + 1] - w[i + 1]; const uz = w[j + 2] - w[i + 2];
      const vx = w[l] - w[i]; const vy = w[l + 1] - w[i + 1]; const vz = w[l + 2] - w[i + 2];
      const pu = Math.ceil(Math.hypot(ux, uy, uz) / (C / 2)) || 1; const pv = Math.ceil(Math.hypot(vx, vy, vz) / (C / 2)) || 1;
      for (let a = 0; a <= pu; a++) for (let e = 0; e <= pv; e++) {
        const r = a / pu; const s = e / pv; if (r + s > 1.0001) break;
        const c = Math.floor((w[i] + r * ux + s * vx - x0) / C); const f = Math.floor((w[i + 1] + r * uy + s * vy - y0) / C); const g = Math.floor((w[i + 2] + r * uz + s * vz - z0) / C);
        if (c >= 0 && f >= 0 && g >= 0 && c < nx && f < ny && g < nz) d[c + f * sy + g * sz] = 0;
      }
    }
  }
  // distancia en dos barridos (pesos 3-4-5: un tercio de celda)
  const antes = []; 
  for (let g = -1; g <= 1; g++) for (let f = -1; f <= 1; f++) for (let c = -1; c <= 1; c++) {
    const o = c * sx + f * sy + g * sz; if (o < 0) antes.push([o, 2 + Math.abs(c) + Math.abs(f) + Math.abs(g)]);
  }
  const barrer = (s) => {
    for (let k = 1; k < nz - 1; k++) { const g = s > 0 ? k : nz - 1 - k;
      for (let l = 1; l < ny - 1; l++) { const f = s > 0 ? l : ny - 1 - l;
        for (let m = 1; m < nx - 1; m++) {
          const i = (s > 0 ? m : nx - 1 - m) + f * sy + g * sz; let q = d[i]; if (!q) continue;
          for (let a = 0; a < 13; a++) { const r = d[i + s * antes[a][0]] + antes[a][1]; if (r < q) q = r; }
          d[i] = q;
        } } }
  };
  barrer(1); barrer(-1);
  const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = Math.min(255, (d[i] * C * 255) / 3 / LEJOS);
  const tx = new THREE.Data3DTexture(u, nx, ny, nz);
  tx.format = THREE.RedFormat; tx.type = THREE.UnsignedByteType; tx.unpackAlignment = 1;
  tx.minFilter = tx.magFilter = THREE.LinearFilter; tx.needsUpdate = true;
  VOL.uVolTex.value.dispose(); VOL.uVolTex.value = tx;
  VOL.uVolMin.value.copy(caja.min); VOL.uVolTam.value.set(nx * C, ny * C, nz * C);
}
