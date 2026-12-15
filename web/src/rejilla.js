import * as THREE from 'three';

// Rejilla de paso para el paseo: qué trozos de suelo están libres, para caminar hasta donde se toca sin atravesar
// paredes ni muebles. Se calcula una vez al entrar (y al quitar o poner muebles) a partir de los triángulos del modelo.
const C = 0.05;                  // lado de la celda (m)
const BANDA = [0.25, 1.6];       // altura que cuenta como obstáculo, sobre el suelo
const HOLGURA = 0.4;             // a menos de esto de una pared, el camino cuesta más: se anda por el centro

const dentro = (x, z, pol) => {
  let c = false;
  for (let i = 0, j = pol.length - 2; i < pol.length; j = i, i += 2) {
    if ((pol[i + 1] > z) !== (pol[j + 1] > z) && x < ((pol[j] - pol[i]) * (z - pol[i + 1])) / (pol[j + 1] - pol[i + 1]) + pol[i]) c = !c;
  }
  return c;
};
// Recorta un polígono (x, y, z seguidos) por una altura: se queda con lo de arriba (s = 1) o lo de abajo (s = -1)
const recorta = (p, y, s) => {
  const r = [];
  for (let i = 0; i < p.length; i += 3) {
    const j = (i + 3) % p.length;
    const a = s * (p[i + 1] - y); const b = s * (p[j + 1] - y);
    if (a >= 0) r.push(p[i], p[i + 1], p[i + 2]);
    if ((a >= 0) !== (b >= 0)) { const t = a / (a - b); r.push(p[i] + t * (p[j] - p[i]), y, p[i + 2] + t * (p[j + 2] - p[i + 2])); }
  }
  return r;
};

export function crearRejilla(estancias, mallas, radio) {
  let x0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let z1 = -Infinity;
  for (const e of estancias) for (const pol of e.poligonos_xy) for (const [x, y] of pol) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, -y); z1 = Math.max(z1, -y);
  }
  const nx = Math.ceil((x1 - x0) / C); const nz = Math.ceil((z1 - z0) / C); const n = nx * nz;
  const col = (x) => Math.floor((x - x0) / C); const fil = (z) => Math.floor((z - z0) / C);
  const cx = (i) => x0 + ((i % nx) + 0.5) * C; const cz = (i) => z0 + (Math.floor(i / nx) + 0.5) * C;
  const rellenar = (pol, pon) => {     // pol: x, z seguidos
    let a0 = Infinity; let a1 = -Infinity; let b0 = Infinity; let b1 = -Infinity;
    for (let i = 0; i < pol.length; i += 2) { a0 = Math.min(a0, pol[i]); a1 = Math.max(a1, pol[i]); b0 = Math.min(b0, pol[i + 1]); b1 = Math.max(b1, pol[i + 1]); }
    for (let f = Math.max(0, fil(b0)); f <= Math.min(nz - 1, fil(b1)); f++) {
      for (let c = Math.max(0, col(a0)); c <= Math.min(nx - 1, col(a1)); c++) if (dentro(x0 + (c + 0.5) * C, z0 + (f + 0.5) * C, pol)) pon(f * nx + c);
    }
  };

  const suelo = new Float32Array(n).fill(NaN);
  for (const e of estancias) for (const pol of e.poligonos_xy) rellenar(pol.flatMap(([x, y]) => [x, -y]), (i) => { suelo[i] = e.centro_m[2]; });

  // obstáculos: cada triángulo, recortado a la banda de altura, dibujado sobre la rejilla
  const d = new Float32Array(n).fill(1e3);
  const v = new THREE.Vector3();
  for (const o of mallas) {
    o.updateWorldMatrix(true, false);
    const p = o.geometry.attributes.position; const idx = o.geometry.index;
    const w = new Float32Array(p.count * 3);
    let alto = -Infinity; let bajo = Infinity;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); v.toArray(w, i * 3); alto = Math.max(alto, v.y); bajo = Math.min(bajo, v.y); }
    if (alto < BANDA[0] || bajo > BANDA[1]) continue;
    const nt = (idx ? idx.count : p.count) / 3;
    for (let t = 0; t < nt; t++) {
      let tri = [];
      for (let k = 0; k < 3; k++) { const i = 3 * (idx ? idx.getX(t * 3 + k) : t * 3 + k); tri.push(w[i], w[i + 1], w[i + 2]); }
      if (Math.max(tri[1], tri[4], tri[7]) < BANDA[0] || Math.min(tri[1], tri[4], tri[7]) > BANDA[1]) continue;
      tri = recorta(recorta(tri, BANDA[0], 1), BANDA[1], -1);
      const pol = []; let area = 0;
      for (let i = 0; i < tri.length; i += 3) pol.push(tri[i], tri[i + 2]);
      for (let i = 0; i < pol.length; i += 2) {
        const j = (i + 2) % pol.length; const dx = pol[j] - pol[i]; const dz = pol[j + 1] - pol[i + 1];
        area += pol[i] * pol[j + 1] - pol[j] * pol[i + 1];
        const pasos = Math.ceil(Math.hypot(dx, dz) / (C / 2)) || 1;
        for (let k = 0; k <= pasos; k++) {
          const c = col(pol[i] + (dx * k) / pasos); const f = fil(pol[i + 1] + (dz * k) / pasos);
          if (c >= 0 && f >= 0 && c < nx && f < nz) d[f * nx + c] = 0;
        }
      }
      if (Math.abs(area) > C * C) rellenar(pol, (i) => { d[i] = 0; });
    }
  }
  // distancia de cada celda al obstáculo más cercano (en celdas), en dos barridos
  const R2 = Math.SQRT2;
  for (let f = 0; f < nz; f++) for (let c = 0; c < nx; c++) {
    const i = f * nx + c;
    if (c) d[i] = Math.min(d[i], d[i - 1] + 1);
    if (f) { d[i] = Math.min(d[i], d[i - nx] + 1); if (c) d[i] = Math.min(d[i], d[i - nx - 1] + R2); if (c < nx - 1) d[i] = Math.min(d[i], d[i - nx + 1] + R2); }
  }
  for (let f = nz - 1; f >= 0; f--) for (let c = nx - 1; c >= 0; c--) {
    const i = f * nx + c;
    if (c < nx - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
    if (f < nz - 1) { d[i] = Math.min(d[i], d[i + nx] + 1); if (c < nx - 1) d[i] = Math.min(d[i], d[i + nx + 1] + R2); if (c) d[i] = Math.min(d[i], d[i + nx - 1] + R2); }
  }

  const pasa = (i) => !Number.isNaN(suelo[i]) && d[i] * C >= radio;
  const celda = (x, z) => { const c = col(x); const f = fil(z); return c < 0 || f < 0 || c >= nx || f >= nz ? -1 : f * nx + c; };
  const libre = (x, z) => { const i = celda(x, z); return i >= 0 && pasa(i); };
  const altura = (x, z) => { const i = celda(x, z); return i < 0 || Number.isNaN(suelo[i]) ? null : suelo[i]; };
  // celda libre más cercana a un punto
  const cercana = (x, z) => {
    let mejor = -1; let dm = Infinity;
    for (let i = 0; i < n; i++) if (pasa(i)) { const q = (cx(i) - x) ** 2 + (cz(i) - z) ** 2; if (q < dm) { dm = q; mejor = i; } }
    return mejor < 0 ? null : { i: mejor, x: cx(mejor), z: cz(mejor), d: Math.sqrt(dm) };
  };
  const recta = (a, b) => {
    const l = Math.hypot(b.x - a.x, b.z - a.z); const pasos = Math.ceil(l / (C / 2)) || 1;
    for (let k = 1; k < pasos; k++) if (!libre(a.x + ((b.x - a.x) * k) / pasos, a.z + ((b.z - a.z) * k) / pasos)) return false;
    return true;
  };

  // Camino más corto desde (xa, za) hasta el sitio alcanzable más cercano a (xb, zb): lista de puntos, o null
  const ruta = (xa, za, xb, zb, lejos = 1.5) => {
    const ini = cercana(xa, za); if (!ini) return null;
    const meta = celda(xb, zb);
    const coste = new Float64Array(n).fill(Infinity); const previa = new Int32Array(n).fill(-1);
    const monton = [[0, ini.i]]; coste[ini.i] = 0;
    const meter = (e) => { let k = monton.push(e) - 1; while (k) { const q = (k - 1) >> 1; if (monton[q][0] <= monton[k][0]) break; [monton[q], monton[k]] = [monton[k], monton[q]]; k = q; } };
    const sacar = () => {
      const r = monton[0]; const u = monton.pop();
      if (monton.length) { monton[0] = u; let k = 0; for (;;) { let m = k; const a = 2 * k + 1; if (a < monton.length && monton[a][0] < monton[m][0]) m = a; if (a + 1 < monton.length && monton[a + 1][0] < monton[m][0]) m = a + 1; if (m === k) break; [monton[m], monton[k]] = [monton[k], monton[m]]; k = m; } }
      return r;
    };
    let fin = -1; let dFin = Infinity;
    while (monton.length) {
      const [g, i] = sacar();
      if (g > coste[i]) continue;
      const q = Math.hypot(cx(i) - xb, cz(i) - zb);
      if (q < dFin) { dFin = q; fin = i; }
      if (i === meta) break;
      const c = i % nx; const f = (i - c) / nx;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        if ((!a && !b) || c + a < 0 || c + a >= nx || f + b < 0 || f + b >= nz) continue;
        const j = i + a + b * nx; if (!pasa(j)) continue;
        const ng = g + (a && b ? R2 : 1) * (d[j] * C < HOLGURA ? 1.6 : 1);
        if (ng < coste[j]) { coste[j] = ng; previa[j] = i; meter([ng, j]); }
      }
    }
    if (fin < 0 || dFin > lejos) return null;
    const puntos = []; for (let i = fin; i >= 0; i = previa[i]) puntos.push({ x: cx(i), z: cz(i) });
    puntos.reverse();
    // se quitan los puntos intermedios que se pueden unir en línea recta
    const r = [puntos[0]]; let a = 0;
    while (a < puntos.length - 1) { let b = puntos.length - 1; while (b > a + 1 && !recta(puntos[a], puntos[b])) b--; r.push(puntos[b]); a = b; }
    return r;
  };
  return { libre, altura, cercana, ruta };
}
