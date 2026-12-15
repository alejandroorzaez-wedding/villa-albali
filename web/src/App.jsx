import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { CameraControls, Environment, Html, Lightformer, Line, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import CameraControlsImpl from 'camera-controls';
import Modelo, { RUTA_DATOS, aThree, tapaRayosX } from './Modelo.jsx';
import { Paseo } from './Paseo.jsx';
import { Barra, Gestos, Hoja, Miniplano, Opciones, Pista, Tarjeta, corto, fmt, useMedia } from './Interfaz.jsx';

// Vistas: planta (ortogonal desde arriba), 3D (siempre sin techos) y paseo por dentro
const ACCION = CameraControlsImpl.ACTION;
const VISTAS = { planta: 'Planta', tresd: '3D', paseo: 'Paseo' };
const CORTE = 2.75;      // corte horizontal, fijo (Alex, 15/12)

// Punto dentro de un polígono (x, y de Blender)
function dentro([x, y], pol) {
  let c = false;
  for (let i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    const [xi, yi] = pol[i]; const [xj, yj] = pol[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// Un clic es pulsar y soltar casi en el mismo sitio, con un solo dedo o botón: al soltar después de girar, desplazar o
// pellizcar no se elige nada (antes, al soltar sobre otra estancia, la elegía)
const PULSACION = { activos: new Set(), x: 0, y: 0, movido: false };
const pulsacionAbajo = (e) => {
  if (PULSACION.activos.size === 0) Object.assign(PULSACION, { x: e.clientX, y: e.clientY, movido: false });
  else PULSACION.movido = true;   // dos dedos: es un gesto, no un clic
  PULSACION.activos.add(e.pointerId);
};
const pulsacionMueve = (e) => {
  if (PULSACION.activos.has(e.pointerId) && Math.hypot(e.clientX - PULSACION.x, e.clientY - PULSACION.y) > (e.pointerType === 'mouse' ? 5 : 10)) PULSACION.movido = true;
};
const pulsacionArriba = (e) => PULSACION.activos.delete(e.pointerId);
const esClic = () => !PULSACION.movido;

const estanciaEn = (datos, p) => datos.estancias.find((e) => e.poligonos_xy.some((pol) => dentro([p.x, -p.z], pol)));
const cajaDe = (e) => {
  const [a, b] = e.caja_m;
  const p = aThree(a); const q = aThree(b);
  return new THREE.Box3(p.clone().min(q), p.clone().max(q));
};

// Encuadre: la casa entera en el hueco que deja la interfaz (margen en píxeles: izquierda, arriba, derecha, abajo)
const margenes = (size, movil) => (movil ? (size.width > size.height ? [16, 14, 16, 76] : [12, 22, 12, 104]) : [270, 28, 290, 96]);
function encuadrarPlanta(cc, caja, size, [l, t, r, b], animado) {
  const c = caja.getCenter(new THREE.Vector3());
  const zoom = Math.min((size.width - l - r) / (caja.max.x - caja.min.x), (size.height - t - b) / (caja.max.z - caja.min.z));
  cc.minZoom = zoom * 0.85; cc.maxZoom = zoom * 9;
  const x = c.x - (l - r) / 2 / zoom; const z = c.z - (t - b) / 2 / zoom;
  cc.setLookAt(x, 30, z + 0.001, x, 0, z, animado);
  cc.zoomTo(zoom, animado);
}
function encuadrar3D(cc, camara, estancias, caja, size, [l, t, r, b], animado) {
  // en vertical se mira a lo largo de la casa (desde el sur), así llena la pantalla; en apaisado, desde el sureste
  const dir = (size.width < size.height ? new THREE.Vector3(0.2, 1.45, 1) : new THREE.Vector3(1.5, 1.6, 1)).normalize();
  const c = caja.getCenter(new THREE.Vector3());
  const der = new THREE.Vector3(0, 1, 0).cross(dir).normalize(); const arr = dir.clone().cross(der);
  const tv = Math.tan(THREE.MathUtils.degToRad(camara.fov) / 2); const th = tv * (size.width / size.height);
  const mv = (size.height - t - b) / size.height; const mh = (size.width - l - r) / size.width;
  const d = distanciaPara(estancias, c, dir, th * mh, tv * mv);
  cc.minDistance = 2.5; cc.maxDistance = d * 1.35;
  c.addScaledVector(arr, ((t - b) / size.height) * tv * d).addScaledVector(der, ((r - l) / size.width) * th * d);
  cc.setLookAt(c.x + dir.x * d, c.y + dir.y * d, c.z + dir.z * d, c.x, c.y, c.z, animado);
}
// distancia justa para que quepan todas las esquinas de esas habitaciones mirando a c desde dir
function distanciaPara(estancias, c, dir, tanH, tanV) {
  const der = new THREE.Vector3(0, 1, 0).cross(dir).normalize(); const arr = dir.clone().cross(der);
  let d = 0; const v = new THREE.Vector3();
  for (const e of estancias) {
    const q = cajaDe(e);
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? q.max.x : q.min.x, i & 2 ? q.max.y : q.min.y, i & 4 ? q.max.z : q.min.z).sub(c);
      d = Math.max(d, v.dot(dir) + Math.abs(v.dot(der)) / tanH, v.dot(dir) + Math.abs(v.dot(arr)) / tanV);
    }
  }
  return d;
}

// Acercarse a la estancia elegida, sin pasarse: se ve entera, centrada en el hueco libre, y con lo que tiene alrededor.
// En 3D se respeta desde dónde se estaba mirando. El hueco de abajo cuenta con la tarjeta
const ACERCAR = 2.4;   // como mucho, cuánto se acerca respecto a ver la casa entera
function encuadrarEstancia(cc, camara, e, size, [l, t, r, b0], planta) {
  const b = b0 + 86;
  const caja = cajaDe(e); const c = caja.getCenter(new THREE.Vector3());
  if (planta) {
    const cabe = Math.min((size.width - l - r) / (caja.max.x - caja.min.x), (size.height - t - b) / (caja.max.z - caja.min.z));
    const zoom = Math.min(cabe * 0.85, (cc.minZoom / 0.85) * ACERCAR);
    const x = c.x - (l - r) / 2 / zoom; const z = c.z - (t - b) / 2 / zoom;
    cc.setLookAt(x, 30, z + 0.001, x, 0, z, true); cc.zoomTo(zoom, true);
    return { zoom };
  }
  const azimut = cc.azimuthAngle; const polar = Math.min(cc.polarAngle, 0.9);   // desde bastante arriba, para ver el suelo
  const dir = new THREE.Vector3().setFromSphericalCoords(1, polar, azimut);
  const der = new THREE.Vector3(0, 1, 0).cross(dir).normalize(); const arr = dir.clone().cross(der);
  const tv = Math.tan(THREE.MathUtils.degToRad(camara.fov) / 2); const th = tv * (size.width / size.height);
  const cabe = distanciaPara([e], c, dir, th * (size.width - l - r) / size.width, tv * (size.height - t - b) / size.height);
  const d = Math.max(cabe * 1.1, cc.maxDistance / 1.35 / ACERCAR);
  c.addScaledVector(arr, ((t - b) / size.height) * tv * d).addScaledVector(der, ((r - l) / size.width) * th * d);
  cc.setLookAt(c.x + dir.x * d, c.y + dir.y * d, c.z + dir.z * d, c.x, c.y, c.z, true);
  return { d };
}

// Resalte de la estancia elegida: sus caras de suelo, en el plano XZ
function Resalte({ estancia, color = '#2b8cff', opacidad = 0.28 }) {
  const geo = useMemo(() => {
    const gs = estancia.poligonos_xy.map((pol) => new THREE.ShapeGeometry(new THREE.Shape(pol.map(([x, y]) => new THREE.Vector2(x, y)))));
    return gs;
  }, [estancia]);
  return (
    <group rotation-x={-Math.PI / 2} position-y={estancia.centro_m[2] + 0.012}>
      {geo.map((g, i) => (
        <mesh key={i} geometry={g} renderOrder={2}>
          <meshBasicMaterial color={color} transparent opacity={opacidad} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

// Nombres y metros de las habitaciones. No capturan el dedo (así se puede arrastrar o pellizcar encima): al tocar, se mira
// si el toque cae en una
function Etiquetas({ datos, elegida, movil }) {
  return datos.estancias.filter((e) => !movil || !['Distribuidor', 'Vestibulo'].includes(e.id)).map((e) => (
    <Html key={e.id} position={aThree([e.centro_m[0], e.centro_m[1], e.centro_m[2] + 0.05])} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
      <div className={`etiqueta${elegida?.id === e.id ? ' activa' : ''}`} data-id={e.id}>
        <b>{movil ? corto(e) : e.nombre}</b>
        <span>{fmt(e.m2_plano)} m²</span>
      </div>
    </Html>
  ));
}
const etiquetaEn = (x, y) => [...document.querySelectorAll('.etiqueta')].find((n) => { const r = n.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; })?.dataset.id;

// ---------- Medir: siempre en recta (eje X o Y desde el primer punto), en horizontal y de pared a pared
// Objetos que no cuentan como "pared" al ajustar la medida
const NO_PARED = /^(Suelo_|Puertas_hojas|Rodapie|Forjado|Falso_techo)/;
const DINTEL = 2.4; // por encima de puertas y ventanas (2,30) y por debajo del falso techo (2,50)
const visible = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
const normalMundo = (h) => h.face.normal.clone().transformDirection(h.object.matrixWorld);

// Primer punto: a qué altura se mide (la del punto pulsado; si es el suelo, la línea va pegada a él
// y el ajuste a la pared se busca 10 cm por encima, sobre el rodapié)
function puntoInicial(hit, vista) {
  const n = normalMundo(hit);
  const suelo = vista === 'planta' || n.y > 0.7;
  const p = hit.point.clone();
  if (vista === 'planta') p.y = 0.02;
  else if (suelo) p.y += 0.01;
  return { p, h: suelo ? hit.point.y + 0.1 : hit.point.y };
}

// Segmento recto desde el primer punto hacia donde apunta el ratón, ajustado a las superficies cercanas
function segmento(ini, punto, solidos, tol, rc) {
  const dx = punto.x - ini.p.x; const dz = punto.z - ini.p.z;
  if (Math.hypot(dx, dz) < 0.02) return null;
  const enX = Math.abs(dx) >= Math.abs(dz);
  const d = new THREE.Vector3(enX ? Math.sign(dx) : 0, 0, enX ? 0 : Math.sign(dz));
  const o = new THREE.Vector3(ini.p.x, ini.h, ini.p.z);
  const tiro = (desde, dir) => { rc.set(desde, dir); rc.near = 0; rc.far = 40; return rc.intersectObjects(solidos, false); };
  const EPS = 0.002;
  // Se buscan paredes a la altura de la medida y también por encima de las puertas (2,40 m): así una medida que cruza
  // el hueco de una puerta o una balconera se ajusta igual al plano de la pared (la línea sigue a la altura elegida)
  const alturas = Math.abs(ini.h - DINTEL) > 0.05 ? [ini.h, DINTEL] : [ini.h];
  const origen = (h, s) => new THREE.Vector3(o.x, h, o.z).addScaledVector(d, s * EPS);
  let delante = alturas.flatMap((h) => tiro(origen(h, -1), d).map((x) => ({ t: x.distance - EPS, sale: normalMundo(x).dot(d) > 0 })))
    .filter((x) => x.t > -EPS).sort((x, y) => x.t - y.t);
  // principio: si el punto cae dentro de un muro, la cara del muro hacia donde se mide; si no, la pared que queda detrás
  let tA = 0; let pegA = false;
  if (delante.length && delante[0].sale && delante[0].t <= tol) { tA = delante[0].t; pegA = true; delante = delante.slice(1); }
  else {
    const atras = Math.min(...alturas.map((h) => tiro(origen(h, 1), d.clone().negate())[0]?.distance ?? Infinity)) - EPS;
    if (atras <= tol) { tA = -atras; pegA = true; }
  }
  // final: la superficie (en esa recta) más cercana a donde apunta el ratón
  const objetivo = enX ? Math.abs(dx) : Math.abs(dz);
  let tB = objetivo; let pegB = false; let mejor = tol;
  for (const h of delante) {
    if (h.t <= tA + 0.01) continue;
    const e = Math.abs(h.t - objetivo);
    if (e <= mejor) { mejor = e; tB = h.t; pegB = true; }
  }
  if (tB <= tA + 0.01) return null;
  const y = ini.p.y;
  const a = o.clone().addScaledVector(d, tA); a.y = y;
  const b = o.clone().addScaledVector(d, tB); b.y = y;
  return { a, b, pegado: [pegA, pegB] };
}

function Medidas({ medidas, actual, previa }) {
  const bola = (p, ok, k) => (
    <mesh key={k} position={p} renderOrder={5}><sphereGeometry args={[ok ? 0.035 : 0.025, 12, 12]} /><meshBasicMaterial color={ok ? '#ff5a36' : '#ffb39f'} depthTest={false} /></mesh>
  );
  const todas = previa ? [...medidas, { ...previa, previa: true }] : medidas;
  return (
    <>
      {actual && !previa && bola(actual.p, true, 'inicio')}
      {todas.map((m, i) => {
        const mitad = m.a.clone().add(m.b).multiplyScalar(0.5);
        return (
          <group key={i}>
            <Line points={[m.a, m.b]} color="#ff5a36" lineWidth={3} dashed={!!m.previa} dashSize={0.08} gapSize={0.05} depthTest={false} renderOrder={5} />
            {bola(m.a, m.pegado[0], 'a')}{bola(m.b, m.pegado[1], 'b')}
            <Html position={mitad} center zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}><div className="cota">{fmt(m.a.distanceTo(m.b))} m</div></Html>
          </group>
        );
      })}
    </>
  );
}

// Brújula: el norte del edificio es -Z en three.js; gira con la cámara
function Brujula({ refFlecha }) {
  const { camera } = useThree();
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (!refFlecha.current) return;
    camera.getWorldDirection(v);
    const up = camera.up.clone();
    // dirección "arriba de la pantalla" proyectada en el suelo
    const arriba = Math.abs(v.y) > 0.99 ? new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion) : v.clone();
    arriba.y = 0; arriba.normalize();
    const ang = Math.atan2(arriba.x, -arriba.z); // 0 = la pantalla mira al norte
    refFlecha.current.style.transform = `rotate(${-ang}rad)`;
    void up;
  });
  return null;
}

// La vivienda no se mueve: las sombras solo se recalculan cuando cambia lo que se ve (en el móvil ahorra mucho)
function Sombras({ cambios }) {
  const faltan = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { faltan.current = 20; }, cambios);
  useFrame(({ gl }) => {
    gl.shadowMap.autoUpdate = false;
    if (faltan.current > 0) { faltan.current--; gl.shadowMap.needsUpdate = true; }
  });
  return null;
}

function Escena({ datos, vista, corte, elegida, setElegida, medir, setMedidas, medidas, actual, setActual, previa, setPrevia, refFlecha, refPose, refPlano, refApp, meta, volando, onLlegada, ocultos, onMuebles, conMuebles, movil, centrar, setMovido }) {
  const paseo = vista === 'paseo';
  const refControles = useRef();
  const refCamara = useRef(null);     // la última cámara de planta o 3D: de ahí sale el vuelo al entrar
  const centro = useMemo(() => {
    const c = new THREE.Box3();
    datos.estancias.forEach((e) => c.union(cajaDe(e)));
    return c;
  }, [datos]);
  const sol = useMemo(() => {
    const d = datos.sol.direccion_blender; // dirección en la que viaja la luz
    return aThree([-d[0] * 25, -d[1] * 25, -d[2] * 25]).add(centro.getCenter(new THREE.Vector3()));
  }, [datos, centro]);

  // Encuadre inicial de cada vista (espera a que el lienzo tenga su tamaño)
  const { size } = useThree();
  const camara = useThree((st) => st.camera);
  // las controles se crean para la cámara activa: hay que esperar a que la de la vista sea la predeterminada
  const listo = size.width > 300 && (vista === 'planta') === !!camara.isOrthographicCamera;
  const ajustada = useRef(null);
  const ajustar = useCallback((animado) => {
    const cc = refControles.current;
    if (!cc) return;
    if (vista === 'planta') encuadrarPlanta(cc, centro, size, margenes(size, movil), animado);
    else encuadrar3D(cc, camara, datos.estancias, centro, size, margenes(size, movil), animado);
    ajustada.current = vista; setMovido(false);
  }, [vista, datos, centro, size, movil, camara, setMovido]);
  const refMovido = useRef(false);
  useEffect(() => {
    const cc = refControles.current;
    if (paseo || !cc || !listo) return undefined;
    // el punto al que se mira no sale de la casa: no se puede perder de vista
    cc.setBoundary(centro.clone().expandByScalar(1));
    if (ajustada.current !== vista || !refMovido.current) { refMovido.current = false; ajustar(false); }
    const movida = () => { if (!refMovido.current) { refMovido.current = true; setMovido(true); } };
    cc.addEventListener('control', movida);
    return () => cc.removeEventListener('control', movida);
  }, [paseo, vista, centro, listo, ajustar, setMovido]);
  useEffect(() => { if (centrar) { refMovido.current = false; ajustar(true); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [centrar]);
  useEffect(() => { if (paseo) ajustada.current = null; }, [paseo]);
  // al elegir una estancia (o al volver a tocarla), la cámara se acerca a ella
  const foco = useRef(null);
  const acercar = useCallback((e) => {
    const cc = refControles.current;
    if (!cc) return;
    foco.current = encuadrarEstancia(cc, camara, e, size, margenes(size, movil), vista === 'planta');
    refMovido.current = true; setMovido(true);
  }, [camara, size, movil, vista, setMovido]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (elegida && !paseo && listo) acercar(elegida); }, [elegida, vista, listo]);
  useFrame(() => {
    if (paseo || !listo) return;
    const c = (refCamara.current ??= { pos: new THREE.Vector3(), quat: new THREE.Quaternion() });
    c.pos.copy(camara.position); c.quat.copy(camara.quaternion);
    c.fov = camara.isOrthographicCamera ? 0 : camara.fov;
    c.alto = camara.isOrthographicCamera ? (camara.top - camara.bottom) / camara.zoom : 0;
  });

  // primer impacto visible y por debajo del corte (el rayo no sabe del recorte)
  const impacto = useCallback((e) => e.intersections.find((i) => visible(i.object) && (corte == null || i.point.y <= corte + 1e-3) && i.object.isMesh && !i.object.userData.ayuda
    && !tapaRayosX(i.point, e.camera.position)), [corte]);   // lo que está en velo (rayos X) se atraviesa

  // medir: superficies a las que se ajusta la medida y tolerancia del ajuste (30 px en pantalla, 30 cm como mínimo)
  const refModelo = useRef();
  const rc = useMemo(() => new THREE.Raycaster(), []);
  const medirHasta = useCallback((punto) => {
    const solidos = [];
    refModelo.current?.traverse((o) => { if (o.isMesh && visible(o) && !NO_PARED.test(o.name)) solidos.push(o); });
    const px = camara.isOrthographicCamera ? 1 / camara.zoom
      : (2 * camara.position.distanceTo(actual.p) * Math.tan(THREE.MathUtils.degToRad(camara.fov) / 2)) / size.height;
    return segmento(actual, punto, solidos, Math.min(1, Math.max(0.3, 30 * px)), rc);
  }, [actual, camara, size, rc]);

  const ultimo = useRef({ t: 0, x: 0, y: 0, p: null });
  const pulsar = useCallback((e) => {
    if (!esClic()) return;
    const hit = impacto(e);
    if (!hit) { if (!medir) setElegida(null); return; }   // fuera de la casa (el rayo da en el entorno, que está oculto)
    e.stopPropagation();
    if (medir) {
      if (!actual) { setActual(puntoInicial(hit, vista)); setPrevia(null); return; }
      const m = medirHasta(hit.point);
      if (m) { setMedidas((l) => [...l, m]); setActual(null); setPrevia(null); }
      return;
    }
    // doble toque: acercarse más, a ese punto (el del primer toque, que ya ha empezado a acercar la estancia)
    const n = e.nativeEvent; const u = ultimo.current;
    const doble = n.timeStamp - u.t < 350 && Math.hypot(n.clientX - u.x, n.clientY - u.y) < 30;
    ultimo.current = { t: doble ? 0 : n.timeStamp, x: n.clientX, y: n.clientY, p: hit.point.clone() };
    const cc = refControles.current;
    if (doble && cc) {
      const p = u.p;
      if (vista === 'planta') { cc.zoomTo(Math.min(cc.maxZoom, (foco.current?.zoom ?? camara.zoom) * 1.8), true); cc.moveTo(p.x, 0, p.z, true); }
      else { cc.dollyTo(Math.max(cc.minDistance, (foco.current?.d ?? cc.distance) * 0.55), true); cc.moveTo(p.x, p.y, p.z, true); }
      refMovido.current = true; setMovido(true);
      return;
    }
    const id = etiquetaEn(n.clientX, n.clientY);
    const e1 = (id ? datos.estancias.find((x) => x.id === id) : estanciaEn(datos, hit.point)) || null;
    foco.current = null;
    if (e1 && e1.id === elegida?.id) acercar(e1); else setElegida(e1);
  }, [impacto, medir, actual, datos, vista, medirHasta, camara, elegida, acercar, setActual, setPrevia, setMedidas, setElegida, setMovido]);

  const mover = useCallback((e) => {
    if (!medir || !actual) return;
    const hit = impacto(e);
    if (hit) setPrevia(medirHasta(hit.point));
  }, [impacto, medir, actual, medirHasta, setPrevia]);

  return (
    <>
      {paseo
        ? <Paseo {...{ datos, refModelo, destino: meta, refPose, refCamara, refPlano, refApp, onLlegada }} muebles={`${JSON.stringify(ocultos)}${conMuebles.length}`} />
        : vista === 'planta'
          ? <OrthographicCamera makeDefault position={[0, 30, 0]} zoom={40} near={0.1} far={200} />
          : <PerspectiveCamera makeDefault position={[10, 12, 6]} fov={40} near={0.05} far={400} />}
      {!paseo && (
        <CameraControls key={camara.uuid} camera={camara} ref={refControles} makeDefault
          minPolarAngle={vista === 'planta' ? 0 : 0.05} maxPolarAngle={vista === 'planta' ? 0 : Math.PI / 2 - 0.08}
          mouseButtons={vista === 'planta' ? { left: ACCION.TRUCK, right: ACCION.TRUCK, middle: ACCION.TRUCK, wheel: ACCION.ZOOM } : { left: ACCION.ROTATE, right: ACCION.SCREEN_PAN, middle: ACCION.SCREEN_PAN, wheel: ACCION.DOLLY }}
          touches={vista === 'planta' ? { one: ACCION.TOUCH_TRUCK, two: ACCION.TOUCH_ZOOM_TRUCK, three: ACCION.NONE } : { one: ACCION.TOUCH_ROTATE, two: ACCION.TOUCH_DOLLY_SCREEN_PAN, three: ACCION.NONE }}
          dollyToCursor smoothTime={0.25} draggingSmoothTime={0.08} />
      )}
      <Brujula refFlecha={refFlecha} />

      {/* en el paseo, el color "de abajo" ilumina los techos: más claro para que no queden pardos */}
      <hemisphereLight args={['#f2f6ff', paseo ? '#d6cfc4' : '#9a8f80', paseo ? 1.25 : 1.1]} />
      <ambientLight intensity={0.25} />
      <directionalLight position={sol} target-position={centro.getCenter(new THREE.Vector3())} intensity={2.4} castShadow
        shadow-mapSize={movil ? [2048, 2048] : [4096, 4096]} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-14} shadow-camera-right={14} shadow-camera-top={14} shadow-camera-bottom={-14} shadow-camera-near={1} shadow-camera-far={70} />
      <Environment resolution={128} frames={1}>
        <Lightformer intensity={1.2} position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={[20, 20, 1]} />
        <Lightformer intensity={0.6} position={[12, 3, -7]} rotation-y={-Math.PI / 2} scale={[20, 6, 1]} color="#e8f0ff" />
        <Lightformer intensity={0.4} position={[-14, 3, -7]} rotation-y={Math.PI / 2} scale={[20, 6, 1]} color="#fff4e6" />
      </Environment>

      <Sombras cambios={[ocultos, corte, vista, volando, conMuebles, movil]} />

      <group ref={refModelo} onClick={paseo ? undefined : pulsar} onPointerMove={medir && actual ? mover : undefined}>
        <Modelo techos={paseo && !volando} corte={corte} ocultos={ocultos} onMuebles={onMuebles}
          rayosX={elegida && vista === 'tresd' ? elegida : null} />
      </group>
      {elegida && !paseo && <Resalte estancia={elegida} />}
      {!paseo && <Etiquetas datos={datos} elegida={elegida} movil={movil} />}
      {!paseo && <Medidas medidas={medidas} actual={actual} previa={previa} />}
    </>
  );
}

export default function App() {
  const [datos, setDatos] = useState(null);
  const [vista, setVista] = useState('planta');
  const [conMuebles, setConMuebles] = useState([]);   // estancias que tienen muebles
  const [ocultos, setOcultos] = useState({});         // estancias a las que se les han quitado
  const [elegida, setElegida] = useState(null);
  const [medir, setMedir] = useState(false);
  const [medidas, setMedidas] = useState([]);
  const [actual, setActual] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [meta, setMeta] = useState(null);             // a qué estancia va el paseo
  const [volando, setVolando] = useState(false);      // la cámara está bajando hacia el paseo
  const [fundido, setFundido] = useState(false);
  const [movido, setMovido] = useState(false);
  const [centrar, setCentrar] = useState(0);
  const [hoja, setHoja] = useState(null);             // null, 'opciones' o 'gestos'
  const [plano, setPlano] = useState(false);
  const refApp = useRef(); const refFlecha = useRef(); const refPlano = useRef(); const refPose = useRef(null);
  const tactil = useMedia('(pointer: coarse)');
  const movil = useMedia('(max-width: 900px), (max-height: 500px), (pointer: coarse)');
  const paseo = vista === 'paseo';
  const corte = paseo ? null : CORTE;

  useEffect(() => { fetch(RUTA_DATOS).then((r) => r.json()).then(setDatos); }, []);
  const dejarDeMedir = useCallback(() => { setMedir(false); setActual(null); setPrevia(null); }, []);
  const irAVista = (v) => {
    if (v === vista) return;
    dejarDeMedir(); setPlano(false); setHoja(null); setMeta(null);
    if (v === 'paseo') { setVolando(true); if (elegida) setMeta({ estancia: elegida }); setElegida(null); }
    setVista(v);
  };
  const llegada = useCallback(() => setVolando(false), []);
  // dentro del paseo, a otra habitación: un fundido corto
  const saltarA = (e) => { setPlano(false); setFundido(true); setTimeout(() => { setMeta({ estancia: e }); setTimeout(() => setFundido(false), 120); }, 200); };
  const cerrarHoja = useCallback(() => setHoja(null), []);
  const empezarAMedir = () => { setHoja(null); setElegida(null); setMedir(true); };
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { dejarDeMedir(); setPlano(false); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [dejarDeMedir]);

  const opciones = <Opciones {...{ datos, vista, conMuebles, ocultos, setOcultos }} onMedir={medir ? null : empezarAMedir} />;

  return (
    <div ref={refApp} className={`app ${movil ? 'movil' : 'escritorio'}${medir ? ' midiendo' : ''}${paseo ? ' paseo' : ''}`}>
      {/* eventPrefix client: el puntero se calcula respecto al lienzo aunque el ratón pase por encima de una etiqueta */}
      <Canvas shadows dpr={[1, 2]} eventPrefix="client" gl={{ antialias: true, localClippingEnabled: true }}
        onCreated={({ gl }) => { if (import.meta.env.DEV) window.__gl = gl; gl.localClippingEnabled = true; gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.0; }}
        onPointerMissed={() => esClic() && !medir && !paseo && setElegida(null)}
        onPointerDown={pulsacionAbajo} onPointerMove={pulsacionMueve} onPointerUp={pulsacionArriba} onPointerCancel={pulsacionArriba}>
        <Suspense fallback={null}>
          {datos && <Escena {...{ datos, vista, corte, elegida, setElegida, medir, medidas, setMedidas, actual, setActual, previa, setPrevia, refFlecha, refPose, refPlano, refApp, meta, volando, onLlegada: llegada, ocultos, onMuebles: setConMuebles, conMuebles, movil, centrar, setMovido }} />}
        </Suspense>
      </Canvas>
      <div className={`fundido${fundido ? ' si' : ''}`} />

      {!movil && <header className="titulo"><h1>Villa Albali · 1ºC</h1><p>Portal 3, planta 1</p></header>}

      {paseo && datos && !volando && <Miniplano {...{ datos, refPlano, abierto: plano, onAbrir: setPlano, onElegir: saltarA }} />}
      {!paseo && movido && !medir && <button className="centrar" onClick={() => setCentrar((n) => n + 1)}>Centrar</button>}

      <div className="pie">
        {conMuebles.length > 0 && !medir && !elegida && !hoja && <Pista vista={vista} tactil={tactil} lista={!volando} />}
        {medir && (
          <div className="medidor">
            <span>{actual ? 'Ahora, hasta dónde' : medidas.length ? 'Otra medida: marca el principio' : 'Marca dónde empieza la medida'}</span>
            {(medidas.length > 0 || actual) && <button onClick={() => { setMedidas([]); setActual(null); setPrevia(null); }}>Borrar</button>}
            <button className="listo" onClick={dejarDeMedir}>Listo</button>
          </div>
        )}
        {elegida && !paseo && !medir && <Tarjeta estancia={elegida} caja={cajaDe(elegida)} onEntrar={() => irAVista('paseo')} onCerrar={() => setElegida(null)} />}
        {!medir && <Barra vistas={VISTAS} vista={vista} onVista={irAVista} onMas={movil ? () => setHoja('opciones') : null} />}
      </div>

      {movil ? hoja && (
        <Hoja onCerrar={cerrarHoja}>
          {hoja === 'gestos'
            ? <><h2>Cómo moverse</h2><Gestos vista={vista} tactil={tactil} /></>
            : <>{opciones}<button className="accion" onClick={() => setHoja('gestos')}>Cómo moverse</button></>}
        </Hoja>
      ) : (
        <>
          <aside className="lateral">{opciones}<details><summary>Cómo moverse</summary><Gestos vista={vista} tactil={tactil} /></details></aside>
          <div className="brujula" title="Norte"><div ref={refFlecha} className="flecha"><span>N</span></div></div>
        </>
      )}
      {!conMuebles.length && <div className="cargando">Cargando la casa…</div>}
    </div>
  );
}
