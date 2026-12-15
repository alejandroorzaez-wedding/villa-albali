import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { aThree } from './Modelo.jsx';
import { crearRejilla } from './rejilla.js';

// ---------- Paseo en primera persona por la vivienda
const OJOS = 1.65;      // altura de los ojos sobre el suelo (m)
const RADIO = 0.22;     // medio ancho del cuerpo: cabe por las puertas (66 cm libres), como el visitante de Unreal
const ANDAR = 1.4;      // m/s
const CORRER = 2.8;
const GIRO = 1.8;       // rad/s con las flechas izquierda/derecha
const VUELO = 1.5;      // s que tarda en bajar la cámara al entrar

// Con qué se choca: todo lo visible salvo suelos, techos, rodapiés, entorno y el vidrio de ventanas y balconeras
// (como en Unreal: así se sale a la terraza y al tendedero; las ventanas tienen antepecho, que sí frena)
const NO_CHOCA = /^(Suelo_|Entorno|Forjado|Falso_techo|Rodapie|Puerta_cocina_vidrio|Ventanas_vidrio|Salon_visillos|Contexto_)/;
const NO_TAPA = /^(Suelo_|Entorno|Forjado|Falso_techo|Rodapie|Contexto_)/;   // para elegir hacia dónde mirar
const visible = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
const mallas = (raiz, vale) => {
  const l = [];
  raiz?.traverse((o) => { if (o.isMesh && !o.userData.ayuda && visible(o) && vale(o.name)) l.push(o); });
  return l;
};
const recortar = (v, a, b) => Math.min(b, Math.max(a, v));
const yawDe = (d) => Math.atan2(-d.x, -d.z);   // la cámara mira a -Z cuando yaw = 0

export function Paseo({ datos, refModelo, destino: meta, refPose, refCamara, refPlano, refApp, muebles, onLlegada }) {
  const refCam = useRef();
  const refAro = useRef();
  const { gl, size } = useThree();
  const rc = useMemo(() => new THREE.Raycaster(), []);
  const teclas = useRef(new Set());
  // estado del paseante: pies (x, y del suelo, z), orientación, altura de los ojos suavizada y camino pendiente
  const st = useRef(null);
  // rejilla de paso: se rehace al quitar o poner muebles o puertas
  const rejilla = useRef(null);
  const paso = () => (rejilla.current ??= crearRejilla(datos.estancias, mallas(refModelo.current, (n) => !NO_CHOCA.test(n)), RADIO));
  useEffect(() => { rejilla.current = null; }, [muebles]);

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

  const colocar = (d, vuelo = null) => {
    const r = paso(); const q = r.libre(d.x, d.z) ? d : r.cercana(d.x, d.z) ?? d;
    const y = r.altura(q.x, q.z) ?? 0;
    st.current = { pos: new THREE.Vector3(q.x, y, q.z), yaw: d.yaw, pitch: d.pitch, ojo: y + OJOS, ruta: [], empuje: 0, vuelo };
    if (import.meta.env.DEV) { window.__paseo = st; window.__paso = paso; }   // para las pruebas
  };

  // Al entrar: en la estancia elegida, si la hay; si no, donde se dejó el último paseo o en la entrada. La cámara baja
  // volando desde donde estaba en la vista de planta o en la 3D
  const primera = useRef(true);
  useEffect(() => {
    const suave = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (primera.current) colocar(meta ? destino(meta.estancia) : refPose.current || destino(null), suave && refCamara.current ? { t: 0, ...refCamara.current } : null);
    else if (meta) colocar(destino(meta.estancia));
    if (primera.current && !st.current.vuelo) onLlegada();
    primera.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);
  useEffect(() => () => {
    const s = st.current;
    if (s) refPose.current = { x: s.pos.x, z: s.pos.z, yaw: s.yaw, pitch: s.pitch };
  }, [refPose]);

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

  // Tocar (o hacer clic en) un sitio: se camina hasta él. Si es una pared o un mueble, hasta el suelo que haya al lado
  const caminarA = (px, py) => {
    const s = st.current; const b = gl.domElement.getBoundingClientRect();
    if (!s || s.vuelo) return;
    rc.setFromCamera(new THREE.Vector2(((px - b.left) / b.width) * 2 - 1, 1 - ((py - b.top) / b.height) * 2), refCam.current);
    rc.near = 0; rc.far = 40;
    const h = rc.intersectObjects(mallas(refModelo.current, (n) => !/^(Entorno|Ventanas_vidrio|Salon_visillos|Contexto_)/.test(n)), false)[0];
    if (!h) return;
    const ruta = paso().ruta(s.pos.x, s.pos.z, h.point.x, h.point.z);
    if (!ruta || ruta.length < 2) return;
    let largo = 0;
    for (let i = 1; i < ruta.length; i++) largo += Math.hypot(ruta[i].x - ruta[i - 1].x, ruta[i].z - ruta[i - 1].z);
    s.ruta = ruta.slice(1); s.v = recortar(largo / 2, ANDAR, 3); s.girar = largo > 1.2;
    const f = ruta.at(-1);
    refAro.current.position.set(f.x, (paso().altura(f.x, f.z) ?? 0) + 0.015, f.z);
  };

  // Gestos. Un dedo (o el ratón) arrastrando: mirar. Con el ratón, como en un juego: a la derecha se mira a la derecha
  // (lo pidió Alex); con el dedo, como en Street View: se "agarra" la imagen. Un toque: caminar hasta ahí.
  // Dos dedos: abrirlos avanza y cerrarlos retrocede, igual que la rueda del ratón.
  useEffect(() => {
    const el = gl.domElement;
    el.style.touchAction = 'none';
    el.style.cursor = 'grab';
    const dedos = new Map(); let toque = null;
    const abertura = () => { const [a, b] = [...dedos.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    const baja = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
      el.setPointerCapture?.(e.pointerId);
      toque = dedos.size === 1 ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
      el.style.cursor = 'grabbing';
    };
    const mueve = (e) => {
      const d = dedos.get(e.pointerId); const s = st.current;
      if (!d || !s) return;
      if (toque && Math.hypot(e.clientX - toque.x, e.clientY - toque.y) > (e.pointerType === 'mouse' ? 5 : 10)) toque = null;
      if (dedos.size === 1) {
        if (!toque) {
          const k = e.pointerType === 'mouse' ? -0.004 : 0.005;
          s.yaw += (e.clientX - d.x) * k;
          s.pitch = recortar(s.pitch + (e.clientY - d.y) * k, -1.3, 1.3);
          s.girar = false;                          // mientras se camina manda el dedo
          d.x = e.clientX; d.y = e.clientY;
        }
      } else if (dedos.size === 2) {
        const antes = abertura(); d.x = e.clientX; d.y = e.clientY;
        s.empuje += (abertura() - antes) * 0.012; s.ruta = [];
      }
    };
    const sube = (e) => {
      if (!dedos.delete(e.pointerId)) return;
      if (toque && e.type === 'pointerup' && e.timeStamp - toque.t < 500) caminarA(e.clientX, e.clientY);
      toque = null;
      if (!dedos.size) el.style.cursor = 'grab';
    };
    const rueda = (e) => { e.preventDefault(); if (st.current) { st.current.empuje -= e.deltaY * 0.004; st.current.ruta = []; } };
    el.addEventListener('pointerdown', baja);
    el.addEventListener('pointermove', mueve);
    el.addEventListener('pointerup', sube);
    el.addEventListener('pointercancel', sube);
    el.addEventListener('wheel', rueda, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', baja);
      el.removeEventListener('pointermove', mueve);
      el.removeEventListener('pointerup', sube);
      el.removeEventListener('pointercancel', sube);
      el.removeEventListener('wheel', rueda);
      el.style.cursor = ''; el.style.touchAction = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl]);

  const aux = useMemo(() => Object.fromEntries(['p', 'd', 'm0', 'm1', 'a0', 'a1'].map((c) => [c, new THREE.Vector3()])), []);
  useFrame(({ clock }, dtReal) => {
    const cam = refCam.current; const s = st.current;
    if (!cam || !s || !refModelo.current) return;
    const dt = Math.min(dtReal, 0.05);
    const t = teclas.current;
    const pulsada = (...c) => c.some((x) => t.has(x));

    if (pulsada('ArrowLeft')) s.yaw += GIRO * dt;
    if (pulsada('ArrowRight')) s.yaw -= GIRO * dt;
    let adelante = (pulsada('KeyW', 'ArrowUp') ? 1 : 0) - (pulsada('KeyS', 'ArrowDown') ? 1 : 0);
    const derecha = (pulsada('KeyD') ? 1 : 0) - (pulsada('KeyA') ? 1 : 0);
    const n = Math.hypot(adelante, derecha);
    const v = n ? ((pulsada('ShiftLeft', 'ShiftRight') ? CORRER : ANDAR) * dt) / n : 0;
    // lo que piden la rueda o los dos dedos se reparte en unos fotogramas, para que no dé tirones
    s.empuje = recortar(s.empuje, -2.5, 2.5);
    const em = Math.abs(s.empuje) < 0.002 ? 0 : recortar(s.empuje * Math.min(1, dt * 8), -0.12, 0.12);
    s.empuje = em ? s.empuje - em : 0;
    adelante = adelante * v + em;
    if (adelante || derecha) {
      s.ruta = [];
      const sin = Math.sin(s.yaw); const cos = Math.cos(s.yaw);
      const dx = -sin * adelante + cos * derecha * v; const dz = -cos * adelante - sin * derecha * v;
      const r = paso();
      const intenta = (ax, az) => { if (!r.libre(s.pos.x + ax, s.pos.z + az)) return false; s.pos.x += ax; s.pos.z += az; return true; };
      if (!intenta(dx, dz)) { intenta(dx, 0); intenta(0, dz); }   // si choca, se desliza a lo largo de la pared
    }
    // camino hasta donde se ha tocado
    if (s.ruta.length) {
      let queda = s.v * dt;
      while (queda > 0 && s.ruta.length) {
        const q = s.ruta[0]; const dx = q.x - s.pos.x; const dz = q.z - s.pos.z; const d = Math.hypot(dx, dz);
        if (s.girar && d > 0.05) {                                // se va girando hacia donde se anda
          const g = Math.atan2(Math.sin(yawDe({ x: dx, z: dz }) - s.yaw), Math.cos(yawDe({ x: dx, z: dz }) - s.yaw));
          s.yaw += g * Math.min(1, dt * 3.5); s.pitch += (-0.12 - s.pitch) * Math.min(1, dt * 2);
        }
        if (d <= queda) { s.pos.x = q.x; s.pos.z = q.z; s.ruta.shift(); queda -= d; } else { s.pos.x += (dx / d) * queda; s.pos.z += (dz / d) * queda; queda = 0; }
      }
    }
    s.pos.y = paso().altura(s.pos.x, s.pos.z) ?? s.pos.y;
    s.ojo += (s.pos.y + OJOS - s.ojo) * Math.min(1, dt * 10);

    const aro = refAro.current;
    if (aro) { aro.visible = s.ruta.length > 0; aro.scale.setScalar(1 + 0.08 * Math.sin(clock.elapsedTime * 7)); }
    refApp.current?.classList.toggle('andando', s.ruta.length > 0 || !!n || !!em);
    if (refPlano.current) refPlano.current.setAttribute('transform', `translate(${s.pos.x} ${s.pos.z}) rotate(${(-s.yaw * 180) / Math.PI})`);

    // campo de visión: unos 90° en horizontal, sin pasarse en el móvil en vertical
    const fov = recortar(THREE.MathUtils.radToDeg(2 * Math.atan(1 / (size.width / size.height))), 50, 85);
    if (Math.abs(cam.fov - fov) > 0.1) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.position.set(s.pos.x, s.ojo, s.pos.z);
    cam.rotation.set(s.pitch, s.yaw, 0, 'YXZ');
    if (s.vuelo) {                                                // bajada desde la vista de arriba
      const w = s.vuelo; w.t += dt / VUELO;
      const k = w.t >= 1 ? 1 : w.t * w.t * (3 - 2 * w.t);
      const alto = w.alto ? w.alto / 2 / Math.tan(THREE.MathUtils.degToRad(fov) / 2) : w.pos.y;   // la planta es ortogonal: a qué altura se vería igual
      aux.p.set(w.pos.x, alto, w.pos.z);
      // se interpola también el punto al que se mira (del suelo que se veía en el centro a lo que habrá delante): así la
      // casa no se sale de la imagen a mitad de camino
      aux.d.set(0, 0, -1).applyQuaternion(w.quat); aux.m0.copy(aux.p).addScaledVector(aux.d, alto / Math.max(0.1, -aux.d.y));
      aux.m1.set(0, 0, -1).applyQuaternion(cam.quaternion).multiplyScalar(2.5).add(cam.position);
      aux.a0.set(0, 1, 0).applyQuaternion(w.quat); aux.a1.set(0, 1, 0).applyQuaternion(cam.quaternion);
      const f = THREE.MathUtils.lerp(w.fov || fov, fov, k);
      if (cam.fov !== f) { cam.fov = f; cam.updateProjectionMatrix(); }
      if (k < 1) {
        cam.position.lerpVectors(aux.p, cam.position, k);
        cam.up.lerpVectors(aux.a0, aux.a1, k).normalize(); cam.lookAt(aux.m0.lerp(aux.m1, k)); cam.up.set(0, 1, 0);
      } else { s.vuelo = null; onLlegada(); }
    }
  });

  return (
    <>
      <PerspectiveCamera ref={refCam} makeDefault fov={70} near={0.05} far={400} />
      <group ref={refAro} visible={false}>
        <mesh rotation-x={-Math.PI / 2} renderOrder={4}><ringGeometry args={[0.15, 0.19, 48]} /><meshBasicMaterial color="#ffffff" transparent opacity={0.95} depthWrite={false} toneMapped={false} /></mesh>
        <mesh rotation-x={-Math.PI / 2} renderOrder={4}><circleGeometry args={[0.06, 32]} /><meshBasicMaterial color="#ffffff" transparent opacity={0.95} depthWrite={false} toneMapped={false} /></mesh>
      </group>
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
