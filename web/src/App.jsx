import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { CameraControls, Environment, Html, Lightformer, Line, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import Modelo, { RUTA_DATOS, aThree, tapaRayosX } from './Modelo.jsx';
import { Joystick, Paseo } from './Paseo.jsx';

// Vistas: planta (ortogonal desde arriba, cortada), maqueta (3D sin techos) y exterior (todo)
const VISTAS = {
  planta: { etiqueta: 'Planta', corte: 1.2, techos: false },
  maqueta: { etiqueta: 'Maqueta 3D', corte: null, techos: false },
  exterior: { etiqueta: 'Exterior', corte: null, techos: true },
  paseo: { etiqueta: 'Paseo', corte: null, techos: true },
};
const fmt = (n, d = 2) => n.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });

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

// Encuadre en planta: zoom ortogonal para que la caja quepa en el hueco que dejan los paneles
function encuadrarPlanta(cc, caja, size, animado, margen = 1.1) {
  const c = caja.getCenter(new THREE.Vector3());
  const ancho = size.width > 600 ? size.width - 2 * 290 : size.width - 20;
  const alto = size.width > 600 ? size.height - 40 : size.height * 0.45;
  const zoom = Math.min(ancho / (caja.max.x - caja.min.x), alto / (caja.max.z - caja.min.z)) / margen;
  cc.setLookAt(c.x, 30, c.z + 0.001, c.x, 0, c.z, animado);
  cc.zoomTo(Math.max(8, zoom), animado);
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

function Etiquetas({ datos, elegida, onElegir }) {
  return datos.estancias.map((e) => (
    <Html key={e.id} position={aThree([e.centro_m[0], e.centro_m[1], e.centro_m[2] + 0.05])} center zIndexRange={[5, 0]}>
      <button className={`etiqueta${elegida?.id === e.id ? ' activa' : ''}`} onClick={() => onElegir(e)}>
        <b>{e.nombre}</b>
        <span>{fmt(e.m2_plano)} m²</span>
      </button>
    </Html>
  ));
}

// ---------- Medir: siempre en recta (eje X o Y desde el primer punto), en horizontal y de pared a pared
// Objetos que no cuentan como "pared" al ajustar la medida
const NO_PARED = /^(Suelo_|Entorno|Puertas_hojas|Rodapie|Forjado|Falso_techo)/;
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

// Muebles: verlos o no, elegir cuáles (por estancia) y, en la cocina, los bajos con puertas o con cajones
function PanelMuebles({ datos, muebles, capas, setCapas, ocultos, setOcultos }) {
  if (!muebles.length) return null;
  const nombre = (id) => datos?.estancias.find((e) => e.id === id)?.nombre ?? id;
  const porEstancia = {};
  for (const m of muebles) (porEstancia[m.estancia] ??= []).push(m);
  const quitados = muebles.filter((m) => ocultos[m.clave]).length;
  return (
    <>
      <h2 className="sep">Muebles</h2>
      <label><input type="checkbox" checked={capas.muebles} onChange={(e) => setCapas({ ...capas, muebles: e.target.checked })} /> Ver muebles</label>
      {capas.muebles && (
        <details className="filtro-muebles">
          <summary>Elegir cuáles{quitados ? ` (${quitados} ${quitados === 1 ? 'oculto' : 'ocultos'})` : ''}</summary>
          {Object.entries(porEstancia).map(([est, lista]) => (
            <fieldset key={est}>
              <legend>{nombre(est)}</legend>
              {lista.map((m) => (
                <label key={m.clave}>
                  <input type="checkbox" checked={!ocultos[m.clave]} onChange={(e) => setOcultos({ ...ocultos, [m.clave]: !e.target.checked })} /> {m.mueble}
                </label>
              ))}
            </fieldset>
          ))}
          <div className="botones">
            <button onClick={() => setOcultos({})} disabled={!quitados}>Ver todos</button>
            <button onClick={() => setOcultos(Object.fromEntries(muebles.map((m) => [m.clave, true])))} disabled={quitados === muebles.length}>Ninguno</button>
          </div>
        </details>
      )}
      {capas.muebles && muebles.some((m) => m.mueble === 'Muebles bajos' && !ocultos[m.clave]) && <BajosCocina capas={capas} setCapas={setCapas} />}
    </>
  );
}

// Alex aún no ha decidido los bajos de la cocina: el modelo trae los dos juegos de frentes
function BajosCocina({ capas, setCapas }) {
  return (
    <div className="eleccion">
      <span>Bajos de la cocina</span>
      <div className="botones">
        <button aria-pressed={!capas.cajones} onClick={() => setCapas({ ...capas, cajones: false })}>Puertas</button>
        <button aria-pressed={!!capas.cajones} onClick={() => setCapas({ ...capas, cajones: true })}>Cajones</button>
      </div>
    </div>
  );
}

function Escena({ datos, vista, capas, corte, elegida, setElegida, medir, medidas, setMedidas, actual, setActual, previa, setPrevia, refControles, refFlecha, salto, refPose, refMando, ocultos, setMuebles }) {
  const v = VISTAS[vista];
  const paseo = vista === 'paseo';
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
  useEffect(() => {
    const cc = refControles.current;
    if (!cc || !listo) return;
    const c = centro.getCenter(new THREE.Vector3());
    if (vista === 'planta') encuadrarPlanta(cc, centro, size, false, 1.05);
    else cc.setLookAt(c.x + 15, 16, c.z + 10, c.x - 0.8, -0.5, c.z, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vista, centro, refControles, listo, camara]);

  // Ir a la estancia elegida
  useEffect(() => {
    const cc = refControles.current;
    if (!cc || !elegida || !listo) return;
    const caja = cajaDe(elegida);
    const c = caja.getCenter(new THREE.Vector3());
    if (vista === 'planta') {
      encuadrarPlanta(cc, caja, size, true, 2.6);
    } else {
      const t = aThree([elegida.centro_m[0], elegida.centro_m[1], 0.9]);
      const r = Math.max(caja.max.x - caja.min.x, caja.max.z - caja.min.z);
      cc.setLookAt(t.x + r * 0.8 + 2, t.y + r * 1.1 + 3, t.z + r * 0.8 + 2, t.x, t.y, t.z, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elegida, vista, refControles]);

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

  const pulsar = useCallback((e) => {
    if (paseo || !esClic()) return;
    const hit = impacto(e);
    if (!hit) return;
    e.stopPropagation();
    if (medir) {
      if (!actual) { setActual(puntoInicial(hit, vista)); setPrevia(null); return; }
      const m = medirHasta(hit.point);
      if (m) { setMedidas((l) => [...l, m]); setActual(null); setPrevia(null); }
      return;
    }
    const est = estanciaEn(datos, hit.point);
    setElegida(est || null);
  }, [paseo, impacto, medir, actual, datos, vista, medirHasta, setActual, setPrevia, setMedidas, setElegida]);

  const mover = useCallback((e) => {
    if (!medir || !actual) return;
    const hit = impacto(e);
    if (hit) setPrevia(medirHasta(hit.point));
  }, [impacto, medir, actual, medirHasta, setPrevia]);

  return (
    <>
      {paseo
        ? <Paseo {...{ datos, refModelo, elegida, salto, refPose, refMando }} />
        : vista === 'planta'
          ? <OrthographicCamera makeDefault position={[0, 30, 0]} zoom={40} near={0.1} far={200} />
          : <PerspectiveCamera makeDefault position={[10, 12, 6]} fov={40} near={0.05} far={400} />}
      {!paseo && (
        <CameraControls key={camara.uuid} camera={camara} ref={refControles} makeDefault
          minPolarAngle={vista === 'planta' ? 0 : 0.05} maxPolarAngle={vista === 'planta' ? 0 : Math.PI / 2 - 0.02}
          minDistance={1} maxDistance={80} minZoom={8} maxZoom={400} dollyToCursor smoothTime={0.35} />
      )}
      <Brujula refFlecha={refFlecha} />

      {/* en el paseo, el color "de abajo" ilumina los techos: más claro para que no queden pardos */}
      <hemisphereLight args={['#f2f6ff', paseo ? '#d6cfc4' : '#9a8f80', paseo ? 1.25 : 1.1]} />
      <ambientLight intensity={0.25} />
      <directionalLight position={sol} target-position={centro.getCenter(new THREE.Vector3())} intensity={2.4} castShadow
        shadow-mapSize={[4096, 4096]} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-14} shadow-camera-right={14} shadow-camera-top={14} shadow-camera-bottom={-14} shadow-camera-near={1} shadow-camera-far={70} />
      <Environment resolution={128} frames={1}>
        <Lightformer intensity={1.2} position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={[20, 20, 1]} />
        <Lightformer intensity={0.6} position={[12, 3, -7]} rotation-y={-Math.PI / 2} scale={[20, 6, 1]} color="#e8f0ff" />
        <Lightformer intensity={0.4} position={[-14, 3, -7]} rotation-y={Math.PI / 2} scale={[20, 6, 1]} color="#fff4e6" />
      </Environment>

      <group ref={refModelo} onClick={pulsar} onPointerMove={mover}>
        <Modelo capas={{ ...capas, techos: paseo || (capas.techos && v.techos) }} corte={corte} ocultos={ocultos} onMuebles={setMuebles}
          rayosX={capas.rayosX && elegida && (vista === 'maqueta' || vista === 'exterior') ? elegida : null} />
      </group>
      {elegida && !paseo && <Resalte estancia={elegida} />}
      {capas.etiquetas && !paseo && <Etiquetas datos={datos} elegida={elegida} onElegir={setElegida} />}
      {!paseo && <Medidas medidas={medidas} actual={actual} previa={previa} />}
    </>
  );
}

export default function App() {
  const [datos, setDatos] = useState(null);
  const [vista, setVista] = useState('planta');
  const [capas, setCapas] = useState({ techos: true, hojas: true, entorno: true, etiquetas: true, muebles: true, cajones: false, rayosX: true });
  const [muebles, setMuebles] = useState([]);     // piezas de mobiliario del modelo (estancia y mueble)
  const [ocultos, setOcultos] = useState({});     // las que se han quitado en el filtro
  const [cortar, setCortar] = useState(true);
  const [altura, setAltura] = useState(1.2);
  const [elegida, setElegida] = useState(null);
  const [medir, setMedir] = useState(false);
  const [medidas, setMedidas] = useState([]);
  const [actual, setActual] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [salto, setSalto] = useState(0);
  const refControles = useRef();
  const refFlecha = useRef();
  const refPose = useRef(null);
  const refMando = useRef({ x: 0, y: 0 });
  const paseo = vista === 'paseo';
  const tactil = useMemo(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches, []);
  const irA = (e) => { setElegida(e); setSalto((n) => n + 1); };

  useEffect(() => { fetch(RUTA_DATOS).then((r) => r.json()).then(setDatos); }, []);
  useEffect(() => {
    const v = VISTAS[vista];
    setCortar(v.corte != null);
    if (v.corte != null) setAltura(v.corte);
    if (vista === 'paseo') { setMedir(false); setActual(null); setPrevia(null); }
  }, [vista]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { setActual(null); setPrevia(null); setMedir(false); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const interiores = datos?.estancias.filter((e) => e.tipo === 'interior') ?? [];
  const exteriores = datos?.estancias.filter((e) => e.tipo === 'exterior') ?? [];
  const total = interiores.reduce((s, e) => s + (e.m2_plano || 0), 0);
  const corte = cortar ? altura : null;
  const caja = elegida ? cajaDe(elegida) : null;

  return (
    <div className={`app${medir ? ' midiendo' : ''}${paseo ? ' paseo' : ''}`}>
      {/* eventPrefix client: el puntero se calcula respecto al lienzo aunque el ratón pase por encima de una etiqueta */}
      <Canvas shadows dpr={[1, 2]} eventPrefix="client" gl={{ antialias: true, localClippingEnabled: true }}
        onCreated={({ gl }) => { if (import.meta.env.DEV) window.__gl = gl; gl.localClippingEnabled = true; gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.0; }}
        onPointerMissed={() => esClic() && !medir && !paseo && setElegida(null)}
        onPointerDown={pulsacionAbajo} onPointerMove={pulsacionMueve} onPointerUp={pulsacionArriba} onPointerCancel={pulsacionArriba}>
        <Suspense fallback={null}>
          {datos && <Escena {...{ datos, vista, capas, corte, elegida, setElegida, medir, medidas, setMedidas, actual, setActual, previa, setPrevia, refControles, refFlecha, salto, refPose, refMando, ocultos, setMuebles }} />}
        </Suspense>
      </Canvas>

      <div className="ui">
        <header className="titulo panel">
          <h1>Villa Albali · 1ºC</h1>
          <p>Portal 3, planta 1 · fase 1: arquitectura</p>
        </header>

        <nav className="vistas panel">
          {Object.entries(VISTAS).map(([k, v]) => (
            <button key={k} aria-pressed={vista === k} onClick={() => setVista(k)}>{v.etiqueta}</button>
          ))}
        </nav>

        <section className="estancias panel">
          <h2>Estancias</h2>
          <ul>
            {interiores.map((e) => (
              <li key={e.id}>
                <button aria-pressed={elegida?.id === e.id} onClick={() => irA(e)}>
                  <span>{e.nombre}</span><span className="m2">{fmt(e.m2_plano)} m²</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="total"><span>Superficie útil</span><b>{fmt(total)} m²</b></div>
          <ul>
            {exteriores.map((e) => (
              <li key={e.id}>
                <button aria-pressed={elegida?.id === e.id} onClick={() => irA(e)}>
                  <span>{e.nombre}</span><span className="m2">{fmt(e.m2_plano)} m²</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {paseo && datos && (
          <div className="ir-a panel">
            <label>
              <span>Ir a</span>
              <select value={elegida?.id ?? ''} onChange={(ev) => irA(datos.estancias.find((x) => x.id === ev.target.value) || null)}>
                <option value="" disabled>Elige una estancia…</option>
                {datos.estancias.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
              </select>
            </label>
            <p className="pista">Arrastra para mirar y usa el joystick para andar.</p>
          </div>
        )}

        {paseo ? (
          <section className="herramientas panel">
            <h2>Paseo</h2>
            {tactil
              ? <p className="pista">Arrastra con el dedo para mirar y usa el joystick para andar.</p>
              : <p className="pista">Arrastra con el ratón para mirar. Anda con W A S D o con las flechas (Mayús para ir más rápido). Elige una estancia en la lista para ir a ella.</p>}
            <label><input type="checkbox" checked={capas.hojas} onChange={(e) => setCapas({ ...capas, hojas: e.target.checked })} /> Hojas de puertas</label>
            <label><input type="checkbox" checked={capas.entorno} onChange={(e) => setCapas({ ...capas, entorno: e.target.checked })} /> Entorno</label>
            <PanelMuebles {...{ datos, muebles, capas, setCapas, ocultos, setOcultos }} />
          </section>
        ) : (
        <section className="herramientas panel">
          <h2>Ver</h2>
          <label><input type="checkbox" checked={cortar} onChange={(e) => setCortar(e.target.checked)} /> Corte horizontal</label>
          {cortar && (
            <label className="deslizador">
              <input type="range" min={0.3} max={2.75} step={0.05} value={altura} onChange={(e) => setAltura(+e.target.value)} />
              <span>{fmt(altura)} m</span>
            </label>
          )}
          {vista === 'exterior' && <label><input type="checkbox" checked={capas.techos} onChange={(e) => setCapas({ ...capas, techos: e.target.checked })} /> Techos</label>}
          <label><input type="checkbox" checked={capas.hojas} onChange={(e) => setCapas({ ...capas, hojas: e.target.checked })} /> Hojas de puertas</label>
          <label><input type="checkbox" checked={capas.etiquetas} onChange={(e) => setCapas({ ...capas, etiquetas: e.target.checked })} /> Nombres y m²</label>
          <label><input type="checkbox" checked={capas.entorno} onChange={(e) => setCapas({ ...capas, entorno: e.target.checked })} /> Entorno</label>
          <PanelMuebles {...{ datos, muebles, capas, setCapas, ocultos, setOcultos }} />
          <h2 className="sep">Medir</h2>
          <div className="botones">
            <button aria-pressed={medir} onClick={() => { setMedir(!medir); setActual(null); setPrevia(null); }}>{medir ? 'Midiendo…' : 'Medir distancia'}</button>
            <button disabled={!medidas.length && !actual} onClick={() => { setMedidas([]); setActual(null); setPrevia(null); }}>Borrar</button>
          </div>
          {medir && <p className="pista">Pulsa el punto de partida y después hacia dónde medir. La medida va siempre recta (de este a oeste o de norte a sur), en horizontal a la altura del primer punto, y se ajusta a las paredes (punto rojo: ajustado). Esc para salir.</p>}
        </section>
        )}

        {elegida && (
          <aside className="ficha panel">
            <header><h2>{elegida.nombre}</h2><button aria-label="Cerrar" onClick={() => setElegida(null)}>×</button></header>
            <dl>
              <div><dt>Superficie (plano)</dt><dd>{fmt(elegida.m2_plano)} m²</dd></div>
              <div><dt>Superficie (modelo)</dt><dd>{fmt(elegida.m2_modelo)} m²</dd></div>
              {elegida.altura_libre_m && <div><dt>Altura libre</dt><dd>{fmt(elegida.altura_libre_m)} m</dd></div>}
              <div><dt>Medidas máximas</dt><dd>{fmt(caja.max.x - caja.min.x)} × {fmt(caja.max.z - caja.min.z)} m</dd></div>
              {elegida.nota && <div><dt>Nota</dt><dd>{elegida.nota}</dd></div>}
            </dl>
            {(vista === 'maqueta' || vista === 'exterior') && (
              <label className="rayos-x"><input type="checkbox" checked={capas.rayosX} onChange={(e) => setCapas({ ...capas, rayosX: e.target.checked })} /> Ver a través de lo que la tapa</label>
            )}
            <p className="pista">El modelo incluye los umbrales de las puertas, por eso su superficie es algo mayor que la del plano.</p>
          </aside>
        )}

        <div className="brujula" title="Norte"><div ref={refFlecha} className="flecha"><span>N</span></div></div>
      </div>
      {paseo && tactil && <Joystick refMando={refMando} />}
      {!datos && <div className="cargando">Cargando el modelo…</div>}
    </div>
  );
}
