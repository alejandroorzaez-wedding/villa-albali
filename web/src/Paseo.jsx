import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { aThree } from './Modelo.jsx';

// ---------- Paseo en primera persona por la vivienda
const OJOS = 1.65;      // altura de los ojos sobre el suelo (m)
const RADIO = 0.22;     // medio ancho del cuerpo: cabe por las puertas (66 cm libres), como el visitante de Unreal
const ESCALON = 0.3;    // lo más que se sube o se baja de un paso (umbrales, terraza)
const ANDAR = 1.4;      // m/s
const CORRER = 2.8;
const GIRO = 1.8;       // rad/s con las flechas izquierda/derecha
const ABAJO = new THREE.Vector3(0, -1, 0);

// Con qué se choca: todo lo visible salvo suelos, techos, rodapiés, entorno y el vidrio de ventanas y balconeras
// (como en Unreal: así se sale a la terraza y al tendedero; las ventanas tienen antepecho, que sí frena)
const NO_CHOCA = /^(Suelo_|Entorno|Forjado|Falso_techo|Rodapie|Ventanas_vidrio|Salon_visillos|Contexto_)/;
const NO_TAPA = /^(Suelo_|Entorno|Forjado|Falso_techo|Rodapie|Contexto_)/;   // para elegir hacia dónde mirar
const visible = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
const mallas = (raiz, vale) => {
  const l = [];
  raiz?.traverse((o) => { if (o.isMesh && visible(o) && vale(o.name)) l.push(o); });
  return l;
};
const recortar = (v, a, b) => Math.min(b, Math.max(a, v));
const yawDe = (d) => Math.atan2(-d.x, -d.z);   // la cámara mira a -Z cuando yaw = 0

export function Paseo({ datos, refModelo, elegida, salto, refPose, refMando }) {
  const refCam = useRef();
  const { gl, size } = useThree();
  const rc = useMemo(() => new THREE.Raycaster(), []);
  const teclas = useRef(new Set());
  // estado del paseante: pies (x, y del suelo, z), orientación y altura de los ojos suavizada
  const st = useRef(null);

  // Suelo bajo un punto: el más alto que no quede por encima de "desde" (null si no hay suelo de la vivienda)
  const sueloEn = (x, z, desde, alcance) => {
    rc.set(new THREE.Vector3(x, desde, z), ABAJO);
    rc.near = 0; rc.far = alcance;
    const h = rc.intersectObjects(mallas(refModelo.current, (n) => n.startsWith('Suelo_')), false)[0];
    return h ? h.point.y : null;
  };
  const distancia = (o, dir, lista, lejos = 20) => {
    rc.set(o, dir); rc.near = 0; rc.far = lejos;
    return rc.intersectObjects(lista, false)[0]?.distance ?? lejos;
  };

  // Dónde aparecer en una estancia: la cámara de Unreal de esa estancia si la hay. Si no, en la puerta mirando hacia
  // dentro (la puerta es la dirección en la que, desde el centro, el rayo sale de la estancia); si no hay hueco, en el
  // centro mirando hacia donde hay más fondo
  const destino = (e) => {
    if (!e || e.id === 'Vestibulo') {
      const [x, y] = datos.inicio.m;
      const g = THREE.MathUtils.degToRad(datos.inicio.yaw_unreal);
      return { x, z: -y, yaw: yawDe({ x: Math.cos(g), z: Math.sin(g) }), pitch: -0.05 };
    }
    const cam = datos.camaras.find((c) => c.id === e.id) || datos.camaras.find((c) => c.id.startsWith(e.id.split('_')[0] + '_'));
    if (cam) {
      const [x, , z] = cam.pos_three; const [dx, dy, dz] = cam.dir_three;
      return { x, z, yaw: yawDe({ x: dx, z: dz }), pitch: Math.asin(recortar(dy, -1, 1)) * 0.6 };
    }
    const c = aThree(e.centro_m);
    const [[x0, y0], [x1, y1]] = e.caja_m;
    // distancia desde el centro hasta el borde de la caja de la estancia (en coordenadas de Blender: x, y = -z)
    const hastaBorde = (dir) => {
      const bx = dir.x; const by = -dir.z; const cx = e.centro_m[0]; const cy = e.centro_m[1];
      const tx = Math.abs(bx) < 1e-6 ? Infinity : ((bx > 0 ? x1 : x0) - cx) / bx;
      const ty = Math.abs(by) < 1e-6 ? Infinity : ((by > 0 ? y1 : y0) - cy) / by;
      return Math.min(tx, ty);
    };
    const tapan = mallas(refModelo.current, (n) => !NO_TAPA.test(n));
    const o = new THREE.Vector3(c.x, c.y + 1.2, c.z);
    let mejor = { d: -1 }; let puerta = null;
    for (let i = 0; i < 32; i++) {
      const a = (i * Math.PI) / 16;
      const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
      const d = distancia(o, dir, tapan);
      const borde = hastaBorde(dir);
      if (d > mejor.d) mejor = { d, dir };
      if (d > borde + 0.4 && (!puerta || d > puerta.d)) puerta = { d, dir, borde };
    }
    if (puerta) {
      // punto del hueco en el borde de la estancia (Blender x, y) y, desde ahí, 35 cm hacia dentro, perpendicular a esa pared
      const qx = e.centro_m[0] + puerta.dir.x * puerta.borde; const qy = e.centro_m[1] - puerta.dir.z * puerta.borde;
      const lados = [[Math.abs(qx - x0), 1, 0], [Math.abs(qx - x1), -1, 0], [Math.abs(qy - y0), 0, 1], [Math.abs(qy - y1), 0, -1]];
      const [, nx, ny] = lados.sort((a, b) => a[0] - b[0])[0];
      const px = recortar(qx + nx * 0.35, x0 + 0.3, x1 - 0.3); const py = recortar(qy + ny * 0.35, y0 + 0.3, y1 - 0.3);
      // mirar hacia la esquina más lejana de la estancia: se ve entera
      const [ex, ey] = [[x0, y0], [x0, y1], [x1, y0], [x1, y1]].sort((a, b) => Math.hypot(b[0] - px, b[1] - py) - Math.hypot(a[0] - px, a[1] - py))[0];
      return { x: px, z: -py, yaw: yawDe({ x: ex - px, z: -(ey - py) }), pitch: -0.25 };
    }
    const atras = distancia(o, mejor.dir.clone().negate(), tapan);
    const p = c.clone().addScaledVector(mejor.dir, -recortar(atras - 0.45, 0, 1.5));
    return { x: p.x, z: p.z, yaw: yawDe(mejor.dir), pitch: -0.08 };
  };

  const colocar = (d) => {
    const y = sueloEn(d.x, d.z, 1.5, 3) ?? 0;
    st.current = { pos: new THREE.Vector3(d.x, y, d.z), yaw: d.yaw, pitch: d.pitch, ojo: y + OJOS };
    if (import.meta.env.DEV) window.__paseo = st;   // para las pruebas
  };

  // Al entrar: en la estancia elegida, si la hay; si no, donde se dejó el último paseo o en la entrada
  useEffect(() => {
    if (!st.current) colocar(elegida ? destino(elegida) : refPose.current || destino(null));
    return () => {
      const s = st.current;
      if (s) refPose.current = { x: s.pos.x, z: s.pos.z, yaw: s.yaw, pitch: s.pitch };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Elegir una estancia en la lista lleva a ella
  const saltoInicial = useRef(salto);
  useEffect(() => {
    if (salto !== saltoInicial.current && elegida) colocar(destino(elegida));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salto]);

  // Teclado: W A S D o flechas; Mayús para correr
  useEffect(() => {
    const t = teclas.current;
    const ignorar = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '');
    const abajo = (e) => {
      if (ignorar(e)) return;
      t.add(e.code);
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    };
    const arriba = (e) => t.delete(e.code);
    const fuera = () => t.clear();
    window.addEventListener('keydown', abajo);
    window.addEventListener('keyup', arriba);
    window.addEventListener('blur', fuera);
    return () => { window.removeEventListener('keydown', abajo); window.removeEventListener('keyup', arriba); window.removeEventListener('blur', fuera); t.clear(); };
  }, []);

  // Mirar arrastrando. Con el ratón, como en un juego: a la derecha se mira a la derecha y hacia abajo se mira abajo
  // (lo pidió Alex). Con el dedo, como en Street View: se "agarra" la imagen
  useEffect(() => {
    const el = gl.domElement;
    el.style.touchAction = 'none';
    el.style.cursor = 'grab';
    let id = null; let lx = 0; let ly = 0;
    const baja = (e) => {
      if (id !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
      id = e.pointerId; lx = e.clientX; ly = e.clientY;
      el.setPointerCapture?.(id);
      el.style.cursor = 'grabbing';
    };
    const mueve = (e) => {
      if (e.pointerId !== id || !st.current) return;
      const k = e.pointerType === 'mouse' ? -0.004 : 0.006;
      st.current.yaw += (e.clientX - lx) * k;
      st.current.pitch = recortar(st.current.pitch + (e.clientY - ly) * k, -1.3, 1.3);
      lx = e.clientX; ly = e.clientY;
    };
    const sube = (e) => { if (e.pointerId === id) { id = null; el.style.cursor = 'grab'; } };
    el.addEventListener('pointerdown', baja);
    el.addEventListener('pointermove', mueve);
    el.addEventListener('pointerup', sube);
    el.addEventListener('pointercancel', sube);
    return () => {
      el.removeEventListener('pointerdown', baja);
      el.removeEventListener('pointermove', mueve);
      el.removeEventListener('pointerup', sube);
      el.removeEventListener('pointercancel', sube);
      el.style.cursor = ''; el.style.touchAction = '';
    };
  }, [gl]);

  // ¿Se puede avanzar "paso" metros en la dirección "dir"? Rayos a la altura de las rodillas y del pecho,
  // desde el centro y desde los dos costados del cuerpo
  const libre = (obst, pos, dir, paso) => {
    const lado = new THREE.Vector3(-dir.z, 0, dir.x);
    for (const h of [0.35, 1.2]) {
      for (const k of [-RADIO, 0, RADIO]) {
        const o = new THREE.Vector3(pos.x, pos.y + h, pos.z).addScaledVector(lado, k);
        if (distancia(o, dir, obst, paso + RADIO) < paso + RADIO) return false;
      }
    }
    return true;
  };

  useFrame((_, dtReal) => {
    const cam = refCam.current; const s = st.current;
    if (!cam || !s || !refModelo.current) return;
    const dt = Math.min(dtReal, 0.05);
    const t = teclas.current; const m = refMando.current;
    const pulsada = (...c) => c.some((x) => t.has(x));

    if (pulsada('ArrowLeft')) s.yaw += GIRO * dt;
    if (pulsada('ArrowRight')) s.yaw -= GIRO * dt;
    let adelante = (pulsada('KeyW', 'ArrowUp') ? 1 : 0) - (pulsada('KeyS', 'ArrowDown') ? 1 : 0) - m.y;
    let derecha = (pulsada('KeyD') ? 1 : 0) - (pulsada('KeyA') ? 1 : 0) + m.x;
    const n = Math.hypot(adelante, derecha);
    if (n > 1) { adelante /= n; derecha /= n; }
    if (n > 0.02) {
      const v = (pulsada('ShiftLeft', 'ShiftRight') ? CORRER : ANDAR) * dt;
      const sin = Math.sin(s.yaw); const cos = Math.cos(s.yaw);
      const dx = (-sin * adelante + cos * derecha) * v;
      const dz = (-cos * adelante - sin * derecha) * v;
      const obst = mallas(refModelo.current, (nm) => !NO_CHOCA.test(nm));
      // si choca, se desliza a lo largo de la pared (los muros van en los ejes)
      const intenta = (ax, az) => {
        const d = Math.hypot(ax, az);
        if (d < 1e-6) return false;
        const dir = new THREE.Vector3(ax / d, 0, az / d);
        if (!libre(obst, s.pos, dir, d)) return false;
        const y = sueloEn(s.pos.x + ax, s.pos.z + az, s.pos.y + ESCALON, 2 * ESCALON);
        if (y == null) return false;
        s.pos.set(s.pos.x + ax, y, s.pos.z + az);
        return true;
      };
      if (!intenta(dx, dz)) { intenta(dx, 0); intenta(0, dz); }
    }
    s.ojo += (s.pos.y + OJOS - s.ojo) * Math.min(1, dt * 10);

    // campo de visión: unos 90° en horizontal, sin pasarse en el móvil en vertical
    const fov = recortar(THREE.MathUtils.radToDeg(2 * Math.atan(1 / (size.width / size.height))), 50, 90);
    if (Math.abs(cam.fov - fov) > 0.1) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.position.set(s.pos.x, s.ojo, s.pos.z);
    cam.rotation.set(s.pitch, s.yaw, 0, 'YXZ');
  });

  return (
    <>
      <PerspectiveCamera ref={refCam} makeDefault fov={70} near={0.05} far={400} />
      <LucesTecho datos={datos} />
    </>
  );
}

// Una luz de techo por estancia (como en Unreal), sin sombras: dentro, con los techos puestos, el sol solo entra por
// las ventanas y la luz del cielo no basta
function LucesTecho({ datos }) {
  return datos.estancias.filter((e) => e.tipo === 'interior').map((e) => {
    const [[x0, y0], [x1, y1]] = e.caja_m;
    const lado = Math.max(x1 - x0, y1 - y0);
    const p = aThree([e.centro_m[0], e.centro_m[1], (e.altura_libre_m || 2.7) - 0.6]);   // algo bajada: el techo recibe una luz más repartida
    return <pointLight key={e.id} position={p} intensity={1.5 + 0.35 * (e.m2_plano || 8)} distance={lado + 2} decay={2} color="#fff1df" />;
  });
}

// Joystick para andar en pantallas táctiles: escribe en refMando.current {x, y} entre -1 y 1 (y < 0 = adelante)
export function Joystick({ refMando }) {
  const refPomo = useRef();
  const id = useRef(null);
  const R = 46;
  const poner = (x, y) => {
    refMando.current = { x: x / R, y: y / R };
    if (refPomo.current) refPomo.current.style.transform = `translate(${x}px, ${y}px)`;
  };
  const mover = (e) => {
    const b = e.currentTarget.getBoundingClientRect();
    let x = e.clientX - (b.left + b.width / 2); let y = e.clientY - (b.top + b.height / 2);
    const d = Math.hypot(x, y);
    if (d > R) { x *= R / d; y *= R / d; }
    poner(x, y);
  };
  return (
    <div className="joystick" aria-label="Andar"
      onPointerDown={(e) => { id.current = e.pointerId; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* */ } mover(e); }}
      onPointerMove={(e) => { if (e.pointerId === id.current) mover(e); }}
      onPointerUp={(e) => { if (e.pointerId === id.current) { id.current = null; poner(0, 0); } }}
      onPointerCancel={() => { id.current = null; poner(0, 0); }}>
      <div className="pomo" ref={refPomo} />
    </div>
  );
}
