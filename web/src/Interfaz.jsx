import { useEffect, useMemo, useRef, useState } from 'react';

// Interfaz del visor. En el móvil: solo una barra abajo y, cuando se pide, una hoja con las opciones. En ordenador, los
// mismos elementos en las esquinas.
export const fmt = (n, d = 2) => n.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
const CORTOS = { Salon_Comedor: 'Salón', Dormitorio_1: 'Principal', Bano_principal: 'Baño 1', Bano_secundario: 'Baño 2' };
export const corto = (e) => CORTOS[e.id] ?? e.nombre;

export function useMedia(consulta) {
  const [si, setSi] = useState(() => window.matchMedia(consulta).matches);
  useEffect(() => {
    const m = window.matchMedia(consulta); const f = () => setSi(m.matches);
    f(); m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [consulta]);
  return si;
}

export function Barra({ vistas, vista, onVista, onMas }) {
  return (
    <nav className="barra">
      {Object.entries(vistas).map(([k, v]) => (
        <button key={k} aria-pressed={vista === k} onClick={() => onVista(k)}>{v}</button>
      ))}
      {onMas && <button className="mas" aria-label="Más opciones" onClick={onMas}><i /><i /><i /></button>}
    </nav>
  );
}

// Habitación elegida: qué es, cuánto mide y la puerta de entrada al paseo
export function Tarjeta({ estancia: e, caja, onEntrar, onCerrar }) {
  return (
    <aside className="tarjeta">
      <div>
        <b>{e.nombre}</b>
        <span>{fmt(e.m2_plano)} m²{e.altura_libre_m ? ` · techo a ${fmt(e.altura_libre_m)} m` : ''}</span>
        <span className="extra">Medidas máximas: {fmt(caja.max.x - caja.min.x)} × {fmt(caja.max.z - caja.min.z)} m</span>
      </div>
      <button className="entrar" onClick={onEntrar}>Entrar</button>
      <button className="cerrar" aria-label="Cerrar" onClick={onCerrar}>×</button>
    </aside>
  );
}

function Interruptor({ valor, onCambio, children }) {
  return (
    <label className="interruptor">
      <span>{children}</span>
      <input type="checkbox" role="switch" checked={valor} onChange={(e) => onCambio(e.target.checked)} />
    </label>
  );
}

const GESTOS = {
  tactil: {
    planta: [['Un dedo', 'mueve el plano'], ['Dos dedos', 'acercan y alejan'], ['Un toque', 'elige una habitación'], ['Doble toque', 'acerca ahí']],
    tresd: [['Un dedo', 'gira la casa'], ['Dos dedos', 'acercan, alejan y mueven'], ['Un toque', 'elige una habitación'], ['Doble toque', 'acerca ahí']],
    paseo: [['Un toque', 'caminas hasta ahí'], ['Un dedo', 'mira alrededor'], ['Dos dedos', 'al abrirlos avanzas; al cerrarlos retrocedes'], ['Miniplano', 'te lleva a otra habitación']],
  },
  raton: {
    planta: [['Arrastrar', 'mueve el plano'], ['Rueda', 'acerca y aleja'], ['Clic', 'elige una habitación'], ['Doble clic', 'acerca ahí']],
    tresd: [['Arrastrar', 'gira la casa'], ['Botón derecho', 'mueve la casa'], ['Rueda', 'acerca y aleja'], ['Clic', 'elige una habitación'], ['Doble clic', 'acerca ahí']],
    paseo: [['Clic', 'caminas hasta ahí'], ['Arrastrar', 'mira alrededor'], ['Rueda', 'avanza y retrocede'], ['W A S D o flechas', 'también sirven; con Mayús, más rápido'], ['Miniplano', 'te lleva a otra habitación']],
  },
};
const PISTAS = {
  tactil: { planta: 'Toca una habitación para entrar en ella', tresd: 'Gira con un dedo, acerca con dos', paseo: 'Toca el suelo para caminar. Arrastra para mirar' },
  raton: { planta: 'Haz clic en una habitación para entrar en ella', tresd: 'Arrastra para girar, usa la rueda para acercar', paseo: 'Haz clic en el suelo para caminar. Arrastra para mirar' },
};

export function Gestos({ vista, tactil }) {
  return (
    <dl className="gestos">
      {GESTOS[tactil ? 'tactil' : 'raton'][vista].map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}
    </dl>
  );
}

// La primera vez que se abre cada vista, una línea que dice qué hacer; se va con el primer toque o sola
const leida = (v) => { try { return localStorage.getItem(`pista-${v}`); } catch { return null; } };
export function Pista({ vista, tactil, lista }) {
  const [ver, setVer] = useState(false);
  useEffect(() => {
    if (!lista || leida(vista)) { setVer(false); return undefined; }
    setVer(true);
    const quitar = () => { setVer(false); try { localStorage.setItem(`pista-${vista}`, '1'); } catch { /* */ } };
    const t = setTimeout(quitar, 7000);
    const abajo = (e) => { if (e.target.tagName === 'CANVAS') quitar(); };
    window.addEventListener('pointerdown', abajo, true);
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', abajo, true); };
  }, [vista, lista]);
  return ver ? <p className="aviso" role="status">{PISTAS[tactil ? 'tactil' : 'raton'][vista]}</p> : null;
}

export function Opciones({ datos, vista, capas, setCapas, conMuebles, ocultos, setOcultos, onMedir }) {
  const orden = datos?.estancias.filter((e) => conMuebles.includes(e.id)) ?? [];
  const alguno = orden.some((e) => !ocultos[e.id]);
  const poner = (k) => (v) => setCapas({ ...capas, [k]: v });
  return (
    <>
      {onMedir && vista !== 'paseo' && <button className="accion" onClick={onMedir}>Medir una distancia</button>}
      {orden.length > 0 && (
        <section>
          <header>
            <h2>Muebles</h2>
            <button className="enlace" onClick={() => setOcultos(alguno ? Object.fromEntries(orden.map((e) => [e.id, true])) : {})}>{alguno ? 'Quitar todos' : 'Poner todos'}</button>
          </header>
          {orden.map((e) => <Interruptor key={e.id} valor={!ocultos[e.id]} onCambio={(v) => setOcultos({ ...ocultos, [e.id]: !v })}>{e.nombre}</Interruptor>)}
        </section>
      )}
      <section>
        <header><h2>Ver</h2></header>
        {vista === 'tresd' && <Interruptor valor={capas.techos} onCambio={poner('techos')}>Techos</Interruptor>}
        <Interruptor valor={capas.hojas} onCambio={poner('hojas')}>Puertas</Interruptor>
        <Interruptor valor={capas.entorno} onCambio={poner('entorno')}>Entorno</Interruptor>
      </section>
    </>
  );
}

// Hoja que sube desde abajo: se cierra tocando fuera o deslizándola hacia abajo
export function Hoja({ onCerrar, children }) {
  const ref = useRef(); const y0 = useRef(null); const dy = useRef(0);
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onCerrar();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onCerrar]);
  const mover = (d) => { dy.current = Math.max(0, d); ref.current.style.transform = `translateY(${dy.current}px)`; };
  const soltar = () => {
    if (y0.current === null) return;
    y0.current = null; ref.current.style.transition = '';
    if (dy.current > 70) onCerrar(); else mover(0);
  };
  return (
    <div className="velo" onClick={onCerrar}>
      <div className="hoja" ref={ref} role="dialog" aria-label="Opciones" onClick={(e) => e.stopPropagation()}>
        <div className="asa"
          onPointerDown={(e) => { y0.current = e.clientY; ref.current.style.transition = 'none'; e.currentTarget.setPointerCapture?.(e.pointerId); }}
          onPointerMove={(e) => y0.current !== null && mover(e.clientY - y0.current)}
          onPointerUp={soltar} onPointerCancel={soltar}><i /></div>
        <div className="cuerpo">{children}</div>
      </div>
    </div>
  );
}

const DESPLAZA = { Dormitorio_1: [0.75, 0], Bano_principal: [-0.1, 0], Salon_Comedor: [0, 0.3], Tendedero: [-0.25, 0] };   // para que el nombre caiga dentro
// Miniplano del paseo: dónde estás y hacia dónde miras. Al tocarlo se abre en grande y se elige otra habitación
export function Miniplano({ datos, refPlano, abierto, onAbrir, onElegir }) {
  const [caja, recintos] = useMemo(() => {
    const ps = datos.estancias.flatMap((e) => e.poligonos_xy.flat());
    const xs = ps.map((p) => p[0]); const zs = ps.map((p) => -p[1]); const m = 0.35;
    const c = [Math.min(...xs) - m, Math.min(...zs) - m, Math.max(...xs) - Math.min(...xs) + 2 * m, Math.max(...zs) - Math.min(...zs) + 2 * m];
    return [c, datos.estancias.map((e) => ({ e, d: e.poligonos_xy.map((pol) => `M${pol.map(([x, y]) => `${x} ${-y}`).join('L')}Z`).join('') }))];
  }, [datos]);
  return (
    <div className={`miniplano${abierto ? ' abierto' : ''}`} onClick={(ev) => { if (ev.target === ev.currentTarget) onAbrir(false); }}>
      <svg viewBox={caja.join(' ')} role={abierto ? undefined : 'button'} aria-label={abierto ? 'Elige una habitación' : 'Abrir el plano'} onClick={() => !abierto && onAbrir(true)}>
        {recintos.map(({ e, d }) => (
          <path key={e.id} d={d} className={e.tipo} data-id={e.id} onClick={() => abierto && onElegir(e)}><title>{e.nombre}</title></path>
        ))}
        {abierto && recintos.filter(({ e }) => !['Distribuidor', 'Vestibulo'].includes(e.id)).map(({ e }) => <text key={e.id} x={e.centro_m[0] + (DESPLAZA[e.id]?.[0] ?? 0)} y={-e.centro_m[1] + (DESPLAZA[e.id]?.[1] ?? 0)}>{corto(e)}</text>)}
        <g ref={refPlano} className="yo"><path d="M0 0L-.95 -1.7A1.95 1.95 0 0 1 .95 -1.7Z" /><circle r=".36" /></g>
      </svg>
    </div>
  );
}
