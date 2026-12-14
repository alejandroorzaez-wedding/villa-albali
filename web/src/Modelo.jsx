import { useEffect, useMemo } from 'react';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';

const BASE = import.meta.env.BASE_URL;
// ?v= huella del GLB (vite.config.js): cada exportación nueva tiene otra URL y no se sirve la de la caché
export const RUTA_GLB = `${BASE}modelo/villa_albali.glb?v=${__VERSION_MODELO__}`;
export const RUTA_DATOS = `${BASE}modelo/estancias.json?v=${__VERSION_MODELO__}`;

// Ejes: Blender (x este, y norte, z arriba) -> three.js (x, z, -y)
export const aThree = ([x, y, z = 0]) => new THREE.Vector3(x, z, -y);

// Capas que se pueden ocultar, por nombre de objeto (el GLB añade .001 a los nombres: se quita)
export const CAPAS = {
  techos: ['Forjado_techo', 'Falso_techo_cocina_banos', 'Canto_terraza_2C', 'Contexto_2C_celosia', 'Contexto_2C_vidrio'],
  hojas: ['Puertas_hojas'],
  entorno: ['Entorno_suelo', 'Entorno_planta_inferior'],
};
export const nombreLimpio = (n) => n.replace(/\.\d{3}$/, '');
export const claveMueble = (d) => `${d.estancia}|${d.mueble}`;

// Plano de corte horizontal compartido por todos los materiales del modelo (y <= altura)
export const PLANO_CORTE = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);
const POCHE = new THREE.Color('#3b4048');
// El macizo solo hace falta con corte; sin corte (maqueta, paseo) las caras traseras se pintan normal y no asoman en las aristas
const POCHE_ACTIVO = { value: 1 };
const NL = String.fromCharCode(10);

// Las caras traseras (el interior de los muros que deja ver el corte) se pintan de gris oscuro, como el macizo de un plano.
// Los muros, forjados y carpinterías son sólidos cerrados con las normales hacia fuera (comprobado en Blender).
function prepararMaterial(m) {
  if (m.userData.preparado) return;
  m.userData.preparado = true;
  if (m.name.startsWith('VA_Entorno')) { m.clippingPlanes = [PLANO_CORTE]; return; }   // el entorno no se corta en macizo
  m.side = THREE.DoubleSide;
  m.shadowSide = THREE.BackSide;
  m.clippingPlanes = [PLANO_CORTE];
  m.clipShadows = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPoche = { value: POCHE };
    sh.uniforms.uPocheActivo = POCHE_ACTIVO;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', ['#include <common>', 'uniform vec3 uPoche;', 'uniform float uPocheActivo;'].join(NL))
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
// la textura cubre 2,40 m (12 filas de tablas). Terrazas: provisional.
const SUELOS = {
  VA_Suelo_nera_nogal: texturaSuelo('nera_nogal', 2.4, true, '#ffffff', 0.6, 1),
  VA_Suelo_terraza: texturaSuelo('baldosa_terrazo', 4.8, false, '#9e9c94'),
};
// Mobiliario (03_cocina.py): texturas sobre las UV del modelo, que van en metros (la veta de la madera, vertical en los frentes)
const CON_UV = {
  VA_Madera_cocina: texturaSuelo('roble_cocina', 1, false, '#ffffff', 0.55, 0.4),
  VA_Encimera_piedra: texturaSuelo('encimera_blanca', 1.5, false, '#ffffff', 0.22, 0.25),
};
// Acero: metal del todo, aquí dentro solo reflejaría el fondo oscuro del entorno y saldría casi negro
const METALES = { VA_Inox: '#c3c5c7', VA_Tirador_acero: '#b5b7b9' };

export default function Modelo({ capas, corte, ocultos, onMuebles }) {
  const { scene } = useGLTF(RUTA_GLB);
  const tex = useTexture({
    nera_nogal: `${BASE}texturas/nera_nogal_color.jpg`,
    nera_nogal_n: `${BASE}texturas/nera_nogal_normal.jpg`,
    baldosa_terrazo: `${BASE}texturas/baldosa_terrazo_color.jpg`,
    baldosa_terrazo_n: `${BASE}texturas/baldosa_terrazo_normal.jpg`,
    roble_cocina: `${BASE}texturas/roble_cocina_color.jpg`,
    roble_cocina_n: `${BASE}texturas/roble_cocina_normal.jpg`,
    encimera_blanca: `${BASE}texturas/encimera_blanca_color.jpg`,
    encimera_blanca_n: `${BASE}texturas/encimera_blanca_normal.jpg`,
  });

  // Una sola vez: nombres, sombras, materiales de suelo y vidrio
  const objetos = useMemo(() => {
    const porNombre = {};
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
      if (m.name.includes('Vidrio')) {
        const v = new THREE.MeshPhysicalMaterial({ name: m.name, color: '#cfe3ea', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false });
        v.clippingPlanes = [PLANO_CORTE];
        scene.traverse((x) => { if (x.isMesh && x.material === m) x.material = v; });
        return;
      }
      const s = SUELOS[m.name] || CON_UV[m.name];
      if (s) {
        for (const [clave, srgb] of [[s.base, true], [`${s.base}_n`, false]]) {
          const t = tex[clave].clone();
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(1 / s.metros, 1 / s.metros);
          t.rotation = s.giro ? Math.PI / 2 : 0;
          t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.anisotropy = 8;
          t.needsUpdate = true;
          if (srgb) m.map = t; else { m.normalMap = t; m.normalScale = new THREE.Vector2(s.relieve, s.relieve); }
        }
        m.color = new THREE.Color(s.tinte);
        m.roughness = s.rugosidad;
      }
      if (METALES[m.name]) {
        m.color = new THREE.Color(METALES[m.name]);
        m.metalness = 0.55;
        m.roughness = 0.32;
      }
      prepararMaterial(m);
    });
    return porNombre;
  }, [scene, tex]);

  // Muebles (03_cocina.py): cada pieza trae "estancia" y "mueble"; la lista va al panel para poder ocultarlos
  const muebles = useMemo(() => Object.values(objetos).filter((o) => o.userData.mueble), [objetos]);
  useEffect(() => {
    const lista = new Map();
    for (const o of muebles) {
      const clave = claveMueble(o.userData);
      if (!lista.has(clave)) lista.set(clave, { clave, estancia: o.userData.estancia, mueble: o.userData.mueble });
    }
    onMuebles?.([...lista.values()]);
  }, [muebles, onMuebles]);

  // Capas visibles
  useEffect(() => {
    for (const [capa, nombres] of Object.entries(CAPAS)) {
      for (const n of nombres) if (objetos[n]) objetos[n].visible = !!capas[capa];
    }
    // muebles: todos, los que no se hayan quitado del filtro y, de los bajos de la cocina, el juego elegido (puertas o cajones)
    for (const o of muebles) {
      const variante = o.userData.variante_bajos;
      o.visible = capas.muebles !== false && !ocultos?.[claveMueble(o.userData)]
        && (!variante || variante === (capas.cajones ? 'cajones' : 'puertas'));
    }
  }, [capas, objetos, muebles, ocultos]);

  // Altura del corte (sin corte: plano muy alto)
  useEffect(() => {
    PLANO_CORTE.constant = corte == null ? 100 : corte;
    POCHE_ACTIVO.value = corte == null ? 0 : 1;
  }, [corte]);

  return <primitive object={scene} />;
}

useGLTF.preload(RUTA_GLB);
