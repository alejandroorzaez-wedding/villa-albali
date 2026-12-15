import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { VOL, VOL_GLSL, calcularVolumen } from './volumen.js';

const BASE = import.meta.env.BASE_URL;
// ?v= huella del GLB (vite.config.js): cada exportación nueva tiene otra URL y no se sirve la de la caché
export const RUTA_GLB = `${BASE}modelo/villa_albali.glb?v=${__VERSION_MODELO__}`;
export const RUTA_DATOS = `${BASE}modelo/estancias.json?v=${__VERSION_MODELO__}`;

// Ejes: Blender (x este, y norte, z arriba) -> three.js (x, z, -y)
export const aThree = ([x, y, z = 0]) => new THREE.Vector3(x, z, -y);

// Techos: solo se ven en el paseo. Por nombre de objeto (el GLB añade .001 a los nombres: se quita)
const TECHOS = ['Forjado_techo', 'Falso_techo_cocina_banos', 'Canto_terraza_2C', 'Contexto_2C_celosia', 'Contexto_2C_vidrio'];
// El entorno (calle y planta de abajo) viene en el GLB, que comparte con Unreal, pero en la web no se ve nunca (Alex, 15/12)
const ENTORNO = ['Entorno_suelo', 'Entorno_planta_inferior'];
export const nombreLimpio = (n) => n.replace(/\.\d{3}$/, '');
const marcar = (que) => requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset[que] = Math.round(performance.now()); }));

// Plano de corte horizontal compartido por todos los materiales del modelo (y <= altura)
export const PLANO_CORTE = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);
const POCHE = new THREE.Color('#3b4048');
// El macizo solo hace falta con corte; sin corte (maqueta, paseo) las caras traseras se pintan normal y no asoman en las aristas
const POCHE_ACTIVO = { value: 1 };
const NL = String.fromCharCode(10);

// Rayos X: con una estancia elegida, lo que hay entre la cámara y ella (paredes, techos, muebles de otras estancias) se
// vuelve translúcido y la estancia se ve entera. Cada fragmento mira si el rayo de la cámara, después de pasar por él,
// entra en la estancia (sus rectángulos de suelo, de suelo a techo): si entra, la tapa. En la pasada normal esos
// fragmentos no se pintan; después se pintan otra vez, solo ellos, como un velo claro (un "fantasma" de cada malla,
// en la capa 1, que solo ve esa segunda pasada).
const RX_MAX = 12;
const CAPA_FANTASMA = 1;
const RX = {
  uRxActivo: { value: 0 },
  uRxN: { value: 0 },
  uRxMin: { value: Array.from({ length: RX_MAX }, () => new THREE.Vector3()) },
  uRxMax: { value: Array.from({ length: RX_MAX }, () => new THREE.Vector3()) },
};
const RX_GLSL = [
  `uniform float uRxActivo; uniform int uRxN; uniform vec3 uRxMin[${RX_MAX}]; uniform vec3 uRxMax[${RX_MAX}];`,
  'varying vec3 vRxPos;',
  // 1 si el fragmento tapa la estancia; lo que está dentro de ella (de cara a la cámara) nunca
  'float rxTapa() {',
  '  if (uRxActivo < 0.5) return 0.0;',
  '  vec3 d = vRxPos - cameraPosition; float tf = length(d); d /= tf;',
  '  vec3 inv = 1.0 / (d + vec3(1e-7));',
  '  bool tapa = false;',
  `  for (int i = 0; i < ${RX_MAX}; i++) {`,
  '    if (i >= uRxN) break;',
  '    if (gl_FrontFacing && all(greaterThan(vRxPos, uRxMin[i])) && all(lessThan(vRxPos, uRxMax[i]))) return 0.0;',
  '    vec3 t0 = (uRxMin[i] - cameraPosition) * inv; vec3 t1 = (uRxMax[i] - cameraPosition) * inv;',
  '    vec3 a = min(t0, t1); vec3 b = max(t0, t1);',
  '    float te = max(max(a.x, a.y), a.z); float ts = min(min(b.x, b.y), b.z);',
  '    if (ts > te && ts > tf + 0.02) tapa = true;',
  '  }',
  '  return tapa ? 1.0 : 0.0;',
  '}'].join('\n');
// Lo mismo en JavaScript, para que al pulsar o medir se atraviese lo que está en velo
const rxDir = new THREE.Vector3();
export function tapaRayosX(p, camara) {
  if (!RX.uRxActivo.value) return false;
  const d = rxDir.subVectors(p, camara); const tf = d.length(); d.divideScalar(tf);
  let tapa = false;
  for (let i = 0; i < RX.uRxN.value; i++) {
    const mn = RX.uRxMin.value[i], mx = RX.uRxMax.value[i];
    if (p.x > mn.x && p.y > mn.y && p.z > mn.z && p.x < mx.x && p.y < mx.y && p.z < mx.z) return false;
    let te = -Infinity, ts = Infinity;
    for (const k of ['x', 'y', 'z']) {
      const inv = 1 / (d[k] + 1e-7), t0 = (mn[k] - camara[k]) * inv, t1 = (mx[k] - camara[k]) * inv;
      te = Math.max(te, Math.min(t0, t1)); ts = Math.min(ts, Math.max(t0, t1));
    }
    if (ts > te && ts > tf + 0.02) tapa = true;
  }
  return tapa;
}
// En los materiales del modelo: posición en el mundo y, en la pasada normal, fuera lo que tapa la estancia
function conRayosX(sh) {
  Object.assign(sh.uniforms, RX);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vRxPos;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvRxPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>\n${RX_GLSL}`)
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (rxTapa() > 0.5) discard;');
}
// El velo: un gris azulado claro, con un poco de sombreado según la orientación para que se lean las paredes
const FANTASMA = new THREE.ShaderMaterial({
  name: 'Fantasma',
  uniforms: { ...RX, uColor: { value: new THREE.Color('#d9e2ec') }, uOpacidad: { value: 0.2 } },
  vertexShader: [
    '#include <common>', '#include <clipping_planes_pars_vertex>', 'varying vec3 vRxPos; varying vec3 vRxNormal;',
    'void main() {', '#include <begin_vertex>', '#include <project_vertex>', '#include <clipping_planes_vertex>',
    '  vRxPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vRxNormal = normalize(mat3(modelMatrix) * normal);', '}'].join('\n'),
  fragmentShader: [
    '#include <common>', '#include <clipping_planes_pars_fragment>', RX_GLSL.replace('varying vec3 vRxPos;', 'varying vec3 vRxPos; varying vec3 vRxNormal;'),
    'uniform vec3 uColor; uniform float uOpacidad;',
    'void main() {', '#include <clipping_planes_fragment>',
    '  if (rxTapa() < 0.5) discard;',
    '  float luz = 0.72 + 0.28 * abs(dot(normalize(vRxNormal), normalize(vec3(0.35, 1.0, 0.55))));',
    '  gl_FragColor = vec4(uColor * luz, uOpacidad);', '#include <colorspace_fragment>', '}'].join('\n'),
  transparent: true, depthWrite: false, clipping: true,
});
FANTASMA.clippingPlanes = [PLANO_CORTE];

// Las caras traseras (el interior de los muros que deja ver el corte) se pintan de gris oscuro, como el macizo de un plano.
// Los muros, forjados y carpinterías son sólidos cerrados con las normales hacia fuera (comprobado en Blender).
function prepararMaterial(m) {
  if (m.userData.preparado) return;
  m.userData.preparado = true;
  if (m.name.startsWith('VA_Entorno')) {   // el entorno no se corta en macizo
    m.clippingPlanes = [PLANO_CORTE];
    m.onBeforeCompile = conRayosX;
    m.customProgramCacheKey = () => 'rx';
    m.needsUpdate = true;
    return;
  }
  m.side = THREE.DoubleSide;
  m.shadowSide = THREE.BackSide;
  m.clippingPlanes = [PLANO_CORTE];
  m.clipShadows = true;
  m.onBeforeCompile = (sh) => {
    conRayosX(sh);
    sh.uniforms.uPoche = { value: POCHE };
    sh.uniforms.uPocheActivo = POCHE_ACTIVO;
    Object.assign(sh.uniforms, VOL);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', ['#include <common>', 'uniform vec3 uPoche;', 'uniform float uPocheActivo;', VOL_GLSL].join(NL))
      .replace('#include <opaque_fragment>', ['outgoingLight *= volSombra(vRxPos, inverseTransformDirection(normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0), viewMatrix));', '#include <opaque_fragment>'].join(NL))
      // la cara inferior del muro coincide con la superior del forjado: el macizo se adelanta un poco para ganar
      .replace('#include <clipping_planes_fragment>', ['#include <clipping_planes_fragment>', 'bool macizo = !gl_FrontFacing && uPocheActivo > 0.5;', 'gl_FragDepth = macizo ? gl_FragCoord.z - (isOrthographic ? 2e-5 : 3e-7) : gl_FragCoord.z;', 'if (macizo) { gl_FragColor = vec4(uPoche, 1.0); return; }'].join(NL));
  };
  m.customProgramCacheKey = () => 'poche';
  m.needsUpdate = true;
}

function texturaSuelo(base, metros, giro, tinte, rugosidad = 0.35, relieve = 0.5) {
  return { base, metros, giro, tinte, rugosidad, relieve };
}
// Acabados (los mismos que en Unreal). Suelo continuo en toda la vivienda: porcelánico Pamesa Nera Nogal 20x120, mate;
// la textura cubre 2,40 m (12 filas de tablas). La terraza y el tendedero, en CON_UV.
const SUELOS = {
  VA_Suelo_nera_nogal: texturaSuelo('nera_nogal', 2.4, true, '#ffffff', 0.6, 1),
};
// Mobiliario (03_cocina.py): texturas sobre las UV del modelo, que van en metros (la veta de la madera, vertical en los frentes)
const CON_UV = {
  VA_Madera_cocina: texturaSuelo('roble_cocina', 1, false, '#ffffff', 0.55, 0.4),
  VA_Nogal_eket: texturaSuelo('nogal_eket', 1, false, '#ffffff', 0.5, 0.4),   // mueble de la tele (06_salon.py)
  VA_Suelo_terraza: texturaSuelo('gres_terraza', 2.4, false, '#d4d2ce', 0.75, 0.6),   // terraza y tendedero (07_terraza.py)
  VA_Encimera_piedra: texturaSuelo('encimera_blanca', 1.5, false, '#ffffff', 0.22, 0.25),
  // azulejo de ducha y bañera (04_banos.py): 1 unidad de UV = el paño entero de la textura (1,80 x 0,90 m)
  VA_Azulejo_liso: texturaSuelo('azulejo_liso', 1, false, '#ffffff', 0.4, 0.5),
  VA_Azulejo_rayado: texturaSuelo('azulejo_rayado', 1, false, '#ffffff', 0.45, 1),
};
// Color medio de cada textura (el que se ve mientras llega la textura)
const MEDIA = { nera_nogal: '#a78366', gres_terraza: '#aca8a3', roble_cocina: '#c4ab98', nogal_eket: '#7a5840', encimera_blanca: '#ebeae6', azulejo_liso: '#e5ded0', azulejo_rayado: '#e9e2d6' };

// Texturas (WebP, npm run texturas): se piden en cuanto llega el modelo y se decodifican fuera del hilo principal
// (ImageBitmap), así la página no se queda congelada al prepararlas. El modelo se enseña en cuanto llega, con el color
// medio de cada acabado, y las texturas se ponen cuando están.
// Safari anterior a 17 y Firefox anterior a 98 no voltean el ImageBitmap: ahí se usa el cargador de siempre (como GLTFLoader).
const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
const SAFARI = /^((?!chrome|android).)*safari/i.test(ua) ? +(ua.match(/Version\/(\d+)/)?.[1] ?? -1) : null;
const FIREFOX = ua.includes('Firefox') ? +(ua.match(/Firefox\/(\d+)/)?.[1] ?? -1) : null;
const CON_BITMAP = typeof createImageBitmap !== 'undefined' && !(SAFARI !== null && SAFARI < 17) && !(FIREFOX !== null && FIREFOX < 98);
function pedirTextura(url) {
  if (!CON_BITMAP) return new THREE.TextureLoader().loadAsync(url);
  const pedir = (quedan) => fetch(url, { priority: 'low' }).then((r) => (r.status >= 500 && quedan ? new Promise((s) => setTimeout(s, 1500)).then(() => pedir(quedan - 1)) : r));   // GitHub a veces da un 503 suelto
  return pedir(3)
    .then((r) => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.blob(); })
    .then((b) => createImageBitmap(b, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
    .then((bmp) => { const t = new THREE.Texture(bmp); t.flipY = false; return t; });
}

// Acero: metal del todo, aquí dentro solo reflejaría el fondo oscuro del entorno y saldría casi negro
// Paredes en un blanco más cálido y techos en un blanco neutro, para que se distingan entre sí (Alex, 15/12). Solo en la web
const PINTURA = { VA_Pared_blanco_roto: '#f0e8da', VA_Techo_blanco: '#f8f8f6' };
const METALES = { VA_Inox: '#c3c5c7', VA_Tirador_acero: '#b5b7b9', VA_Cromo: '#d3d5d8' };

export default function Modelo({ techos, corte, ocultos, onMuebles, rayosX }) {
  const { scene } = useGLTF(RUTA_GLB);

  // Una sola vez: nombres, sombras, materiales de suelo y vidrio (los que llevan textura, de momento con su color medio)
  const [objetos, conTextura] = useMemo(() => {
    const porNombre = {};
    const conTextura = [];
    const hechos = new Set();
    scene.traverse((o) => {
      if (!o.isMesh) return;
      // un objeto con varios materiales llega como un grupo (con el nombre) y una malla por material: se enciende y apaga el grupo
      const nodo = !o.userData.nombre && o.parent?.userData?.nombre ? o.parent : o;
      o.name = nombreLimpio(nodo.userData.nombre || o.name);
      porNombre[o.name] = nodo;
      const m = o.material;
      const esSuelo = o.name.startsWith('Suelo_');
      o.castShadow = !esSuelo && !m.name.includes('Vidrio');
      o.receiveShadow = true;
      if (hechos.has(m)) return;
      hechos.add(m);
      if (m.name === 'VA_Vidrio_bombilla') {   // bombilla Hue encendida a 2200 K
        const v = new THREE.MeshBasicMaterial({ name: m.name, color: '#ffa550', transparent: true, opacity: 0.6, depthWrite: false });
        v.clippingPlanes = [PLANO_CORTE];
        scene.traverse((x) => { if (x.isMesh && x.material === m) x.material = v; });
        return;
      }
      if (m.name === 'VA_Vidrio_translucido') {   // corredera de la cocina: cristal mate, se intuye lo de detrás
        const v = new THREE.MeshStandardMaterial({ name: m.name, color: '#eef3f3', roughness: 0.6, metalness: 0, transparent: true, opacity: 0.72, depthWrite: false });
        v.clippingPlanes = [PLANO_CORTE];
        scene.traverse((x) => { if (x.isMesh && x.material === m) x.material = v; });
        return;
      }
      if (m.name.includes('Vidrio')) {
        const v = new THREE.MeshPhysicalMaterial({ name: m.name, color: '#cfe3ea', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false });
        v.clippingPlanes = [PLANO_CORTE];
        scene.traverse((x) => { if (x.isMesh && x.material === m) x.material = v; });
        return;
      }
      if (m.name === 'VA_Visillo') {   // visillos del salón: translúcidos y sin sombra
        o.castShadow = false;
        const v = new THREE.MeshStandardMaterial({ name: m.name, color: '#f4f4f1', roughness: 0.95, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
        v.clippingPlanes = [PLANO_CORTE];
        scene.traverse((x) => { if (x.isMesh && x.material === m) x.material = v; });
        return;
      }
      const s = SUELOS[m.name] || CON_UV[m.name];
      if (s) {
        m.color = new THREE.Color(MEDIA[s.base]).multiply(new THREE.Color(s.tinte));
        m.roughness = s.rugosidad;
        conTextura.push([m, s]);
      }
      if (PINTURA[m.name]) m.color = new THREE.Color(PINTURA[m.name]);
      if (METALES[m.name]) {
        m.color = new THREE.Color(METALES[m.name]);
        m.metalness = 0.55;
        m.roughness = 0.32;
      }
      prepararMaterial(m);
    });
    // fantasma de cada malla (menos los vidrios, que ya se ven a través): hijo suyo, así se enciende y apaga con ella
    const mallas = [];
    scene.traverse((o) => { if (o.isMesh && !o.userData.fantasma && !o.material.name.includes('Vidrio')) mallas.push(o); });
    for (const o of mallas) {
      const f = new THREE.Mesh(o.geometry, FANTASMA);
      f.layers.set(CAPA_FANTASMA);
      f.raycast = () => {};
      f.userData.ayuda = true;
      o.userData.fantasma = f;
      o.add(f);
    }
    return [porNombre, conTextura];
  }, [scene]);

  // Texturas: cada material la suya en cuanto llegan su color y su relieve
  useEffect(() => {
    let vivo = true;
    const tx = texturas();
    Promise.all(conTextura.map(async ([m, s]) => {
      const [color, relieve] = await Promise.all([tx[s.base], tx[`${s.base}_n`]]);
      if (!vivo || m.userData.texturizado) return;
      m.userData.texturizado = true;
      for (const [base, srgb] of [[color, true], [relieve, false]]) {
        const t = base.clone();
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(1 / s.metros, 1 / s.metros);
        t.rotation = s.giro ? Math.PI / 2 : 0;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 8;
        t.needsUpdate = true;
        if (srgb) m.map = t; else { m.normalMap = t; m.normalScale = new THREE.Vector2(s.relieve, s.relieve); }
      }
      m.color = new THREE.Color(s.tinte);
      m.needsUpdate = true;
    })).then(() => vivo && marcar('texturas'), (e) => console.warn('Texturas:', e));
    return () => { vivo = false; };
  }, [conTextura]);

  // Muebles (03_cocina.py): cada pieza trae "estancia"; las estancias con muebles van al panel, para ocultarlos por habitación
  const muebles = useMemo(() => Object.values(objetos).filter((o) => o.userData.mueble), [objetos]);
  useEffect(() => {
    onMuebles?.([...new Set(muebles.map((o) => o.userData.estancia))]);
  }, [muebles, onMuebles]);

  // Capas visibles
  useEffect(() => {
    for (const n of TECHOS) if (objetos[n]) objetos[n].visible = !!techos;
    for (const n of ENTORNO) if (objetos[n]) objetos[n].visible = false;
    // muebles: los de las habitaciones que no se hayan quitado. Los bajos de la cocina, con cajones (Alex, 15/12)
    for (const o of muebles) {
      const variante = o.userData.variante_bajos;
      o.visible = !ocultos?.[o.userData.estancia] && (!variante || variante === 'cajones');
    }
  }, [techos, objetos, muebles, ocultos]);

  // Sombra de rincones: solo en el paseo. Se prepara un momento después de enseñar la casa y al quitar o poner muebles
  useEffect(() => {
    const t = setTimeout(() => {
      const t0 = performance.now();
      calcularVolumen(scene, (o) => { for (let x = o; x; x = x.parent) if (!x.visible && !TECHOS.includes(x.name) && !TECHOS.includes(nombreLimpio(x.userData.nombre || ''))) return false; return true; });
      if (import.meta.env.DEV) window.__volumen = [Math.round(performance.now() - t0), VOL];
    }, 400);
    return () => clearTimeout(t);
  }, [scene, muebles, ocultos]);
  useEffect(() => { VOL.uVolFuerza.value = techos ? 1 : 0; }, [techos]);

  // Rayos X hacia la estancia elegida: sus rectángulos de suelo, de suelo a techo (2 cm hacia dentro, para que las caras
  // de sus propias paredes cuenten como pared)
  useEffect(() => {
    const e = rayosX;
    RX.uRxActivo.value = e ? 1 : 0;
    if (!e) return;
    const [z0, z1] = [e.caja_m[0][2] - 0.05, e.caja_m[1][2] + 0.02];
    const pols = e.poligonos_xy.slice(0, RX_MAX);
    pols.forEach((pol, i) => {
      const xs = pol.map((q) => q[0]), ys = pol.map((q) => q[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs) + 0.02, Math.max(...xs) - 0.02, Math.min(...ys) + 0.02, Math.max(...ys) - 0.02];
      RX.uRxMin.value[i].set(x0, z0, -y1);   // Blender (x, y, z) -> three (x, z, -y)
      RX.uRxMax.value[i].set(x1, z1, -y0);
    });
    RX.uRxN.value = pols.length;
  }, [rayosX]);
  useEffect(() => () => { RX.uRxActivo.value = 0; }, []);

  // Dos pasadas cuando hay rayos X: la normal (sin lo que tapa) y el velo, encima, sin tocar el fondo ni las sombras
  useFrame(({ gl, scene: escena, camera }) => {
    gl.render(escena, camera);
    if (!RX.uRxActivo.value) return;
    const [capas0, borrar, sombras] = [camera.layers.mask, gl.autoClear, gl.shadowMap.autoUpdate];
    gl.autoClear = false; gl.shadowMap.autoUpdate = false; camera.layers.set(CAPA_FANTASMA);
    gl.render(escena, camera);
    camera.layers.mask = capas0; gl.autoClear = borrar; gl.shadowMap.autoUpdate = sombras;
  }, 1);

  // Marca en la página cuándo se ve el modelo (tras pintar dos fotogramas): sirve para medir lo que tarda en cargar
  useEffect(() => { marcar('modelo'); }, []);

  // Altura del corte (sin corte: plano muy alto)
  useEffect(() => {
    PLANO_CORTE.constant = corte == null ? 100 : corte;
    POCHE_ACTIVO.value = corte == null || corte > 2.7 ? 0 : 1;   // por encima de los muros (2,70) no hay macizo que pintar
  }, [corte]);

  return <primitive object={scene} />;
}

useGLTF.preload(RUTA_GLB);
// Se piden cuando ya está el modelo (en una conexión lenta le quitarían ancho de banda), una sola vez
let TEXTURAS = null;
const texturas = () => (TEXTURAS ??= Object.fromEntries(Object.keys(MEDIA).flatMap((b) => [
  [b, pedirTextura(`${BASE}texturas/${b}_color.webp`)],
  [`${b}_n`, pedirTextura(`${BASE}texturas/${b}_normal.webp`)],
])));
