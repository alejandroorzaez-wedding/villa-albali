import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { CameraControls, Environment, Html, Lightformer, Line, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import Modelo, { RUTA_DATOS, aThree } from './Modelo.jsx';

// Vistas: planta (ortogonal desde arriba, cortada), maqueta (3D sin techos) y exterior (todo)
const VISTAS = {
  planta: { etiqueta: 'Planta', corte: 1.2, techos: false },
  maqueta: { etiqueta: 'Maqueta 3D', corte: null, techos: false },
  exterior: { etiqueta: 'Exterior', corte: null, techos: true },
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

// Mediciones: segmentos con su longitud
function Medidas({ medidas, actual }) {
  const todas = actual ? [...medidas, actual] : medidas;
  return todas.map((m, i) => {
    if (m.length < 2) return (
      <mesh key={i} position={m[0]}><sphereGeometry args={[0.03, 12, 12]} /><meshBasicMaterial color="#ff5a36" depthTest={false} /></mesh>
    );
    const [a, b] = m;
    const mitad = a.clone().add(b).multiplyScalar(0.5);
    return (
      <group key={i}>
        <Line points={[a, b]} color="#ff5a36" lineWidth={3} depthTest={false} renderOrder={5} />
        {[a, b].map((p, k) => <mesh key={k} position={p} renderOrder={5}><sphereGeometry args={[0.03, 12, 12]} /><meshBasicMaterial color="#ff5a36" depthTest={false} /></mesh>)}
        <Html position={mitad} center zIndexRange={[20, 10]}><div className="cota">{fmt(a.distanceTo(b))} m</div></Html>
      </group>
    );
  });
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

function Escena({ datos, vista, capas, corte, elegida, setElegida, medir, medidas, setMedidas, actual, setActual, refControles, refFlecha }) {
  const v = VISTAS[vista];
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

  const pulsar = useCallback((e) => {
    // primer impacto visible y por debajo del corte (el rayo no sabe del recorte)
    const vis = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
    const hit = e.intersections.find((i) => vis(i.object) && (corte == null || i.point.y <= corte + 1e-3) && i.object.isMesh && !i.object.userData.ayuda);
    if (!hit) return;
    e.stopPropagation();
    if (medir) {
      const p = hit.point.clone();
      if (vista === 'planta') p.y = 0.02;
      if (!actual) setActual([p]);
      else { setMedidas((m) => [...m, [actual[0], p]]); setActual(null); }
      return;
    }
    const est = estanciaEn(datos, hit.point);
    setElegida(est || null);
  }, [medir, actual, corte, datos, vista, setActual, setMedidas, setElegida]);

  return (
    <>
      {vista === 'planta'
        ? <OrthographicCamera makeDefault position={[0, 30, 0]} zoom={40} near={0.1} far={200} />
        : <PerspectiveCamera makeDefault position={[10, 12, 6]} fov={40} near={0.05} far={400} />}
      <CameraControls key={camara.uuid} camera={camara} ref={refControles} makeDefault
        minPolarAngle={vista === 'planta' ? 0 : 0.05} maxPolarAngle={vista === 'planta' ? 0 : Math.PI / 2 - 0.02}
        minDistance={1} maxDistance={80} minZoom={8} maxZoom={400} dollyToCursor smoothTime={0.35} />
      <Brujula refFlecha={refFlecha} />

      <hemisphereLight args={['#f2f6ff', '#9a8f80', 1.1]} />
      <ambientLight intensity={0.25} />
      <directionalLight position={sol} target-position={centro.getCenter(new THREE.Vector3())} intensity={2.4} castShadow
        shadow-mapSize={[4096, 4096]} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-14} shadow-camera-right={14} shadow-camera-top={14} shadow-camera-bottom={-14} shadow-camera-near={1} shadow-camera-far={70} />
      <Environment resolution={128} frames={1}>
        <Lightformer intensity={1.2} position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={[20, 20, 1]} />
        <Lightformer intensity={0.6} position={[12, 3, -7]} rotation-y={-Math.PI / 2} scale={[20, 6, 1]} color="#e8f0ff" />
        <Lightformer intensity={0.4} position={[-14, 3, -7]} rotation-y={Math.PI / 2} scale={[20, 6, 1]} color="#fff4e6" />
      </Environment>

      <group onClick={pulsar}>
        <Modelo capas={{ ...capas, techos: capas.techos && v.techos }} corte={corte} />
      </group>
      {elegida && <Resalte estancia={elegida} />}
      {capas.etiquetas && <Etiquetas datos={datos} elegida={elegida} onElegir={setElegida} />}
      <Medidas medidas={medidas} actual={actual} />
    </>
  );
}

export default function App() {
  const [datos, setDatos] = useState(null);
  const [vista, setVista] = useState('planta');
  const [capas, setCapas] = useState({ techos: true, hojas: true, entorno: true, etiquetas: true });
  const [cortar, setCortar] = useState(true);
  const [altura, setAltura] = useState(1.2);
  const [elegida, setElegida] = useState(null);
  const [medir, setMedir] = useState(false);
  const [medidas, setMedidas] = useState([]);
  const [actual, setActual] = useState(null);
  const refControles = useRef();
  const refFlecha = useRef();

  useEffect(() => { fetch(RUTA_DATOS).then((r) => r.json()).then(setDatos); }, []);
  useEffect(() => {
    const v = VISTAS[vista];
    setCortar(v.corte != null);
    if (v.corte != null) setAltura(v.corte);
  }, [vista]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { setActual(null); setMedir(false); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const interiores = datos?.estancias.filter((e) => e.tipo === 'interior') ?? [];
  const exteriores = datos?.estancias.filter((e) => e.tipo === 'exterior') ?? [];
  const total = interiores.reduce((s, e) => s + (e.m2_plano || 0), 0);
  const corte = cortar ? altura : null;
  const caja = elegida ? cajaDe(elegida) : null;

  return (
    <div className={`app${medir ? ' midiendo' : ''}`}>
      <Canvas shadows dpr={[1, 2]} gl={{ antialias: true, localClippingEnabled: true }}
        onCreated={({ gl }) => { gl.localClippingEnabled = true; gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.0; }}
        onPointerMissed={() => !medir && setElegida(null)}>
        <Suspense fallback={null}>
          {datos && <Escena {...{ datos, vista, capas, corte, elegida, setElegida, medir, medidas, setMedidas, actual, setActual, refControles, refFlecha }} />}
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
                <button aria-pressed={elegida?.id === e.id} onClick={() => setElegida(e)}>
                  <span>{e.nombre}</span><span className="m2">{fmt(e.m2_plano)} m²</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="total"><span>Superficie útil</span><b>{fmt(total)} m²</b></div>
          <ul>
            {exteriores.map((e) => (
              <li key={e.id}>
                <button aria-pressed={elegida?.id === e.id} onClick={() => setElegida(e)}>
                  <span>{e.nombre}</span><span className="m2">{fmt(e.m2_plano)} m²</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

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
          <h2 className="sep">Medir</h2>
          <div className="botones">
            <button aria-pressed={medir} onClick={() => { setMedir(!medir); setActual(null); }}>{medir ? 'Midiendo…' : 'Medir distancia'}</button>
            <button disabled={!medidas.length && !actual} onClick={() => { setMedidas([]); setActual(null); }}>Borrar</button>
          </div>
          {medir && <p className="pista">Pulsa dos puntos del modelo. En planta, la medida es horizontal. Esc para salir.</p>}
        </section>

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
            <p className="pista">El modelo incluye los umbrales de las puertas, por eso su superficie es algo mayor que la del plano.</p>
          </aside>
        )}

        <div className="brujula" title="Norte"><div ref={refFlecha} className="flecha"><span>N</span></div></div>
      </div>
      {!datos && <div className="cargando">Cargando el modelo…</div>}
    </div>
  );
}
