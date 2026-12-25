import { StrictMode, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import type { MensajePantalla } from '../../servidor/juego';
import type { FormatoPantalla, MensajePantallaConFormato } from '../../servidor/pantalla';
import '../compartido/estilos.css';
import { Belen, Guirnalda } from '../compartido/adornos';
import { Avatares, Confeti, ListaCanciones, Marcador } from '../compartido/componentes';
import { colorDeEquipo } from '../compartido/equipos';
import { urlWs, useConexion } from '../compartido/conexion';
import { INFO_PRUEBA } from '../compartido/pruebas';
import { DURACION_GIRO_MS, Ruleta } from '../compartido/ruleta';
import { Sonidos, guardarAjustes, leerAjustes } from '../compartido/sonidos';
import { useCuenta } from '../compartido/tiempo';
import { Intro, hayIntro } from '../intro/Intro';

/*
 * Pantalla, en dos formatos:
 *  - tele (16:9, 1920 × 1080, se lee a 3 metros): una ventana del propio Mac, ampliada a la tele.
 *  - iPad (4:3, p. ej. 1194 × 834): se abre por la wifi con el QR del DJ, que lleva la llave.
 * El DJ elige el formato o lo deja en «automático» (por la forma de la pantalla).
 * Nunca recibe la solución antes de tiempo: el servidor no se la manda.
 */

const sonidos = new Sonidos();

type Estilo = CSSProperties & { '--t'?: string };

/**
 * Llave para abrir la Pantalla por la red (iPad). Llega en el enlace del QR; se guarda y se quita de la barra
 * de direcciones para que no quede a la vista. En el Mac (puerto de Control) no hay llave y no hace falta.
 */
const LLAVE: string | null = (() => {
  const nueva = new URLSearchParams(location.search).get('llave');
  if (nueva) {
    localStorage.setItem('ruleta.pantalla.llave', nueva);
    history.replaceState(null, '', location.pathname);
  }
  return nueva ?? localStorage.getItem('ruleta.pantalla.llave');
})();
const conLlave = (ruta: string, extra: Record<string, string> = {}) => `${ruta}?${new URLSearchParams({ ...extra, llave: LLAVE ?? '' })}`;
const RUTA_RED = LLAVE ? conLlave('/api/pantalla/red') : '/api/control/red?consumir=0';
const rutaQr = (codigo: string, direccion: string) =>
  LLAVE ? conLlave('/api/pantalla/qr.svg', { c: codigo, d: direccion }) : `/api/control/qr.svg?c=${codigo}&d=${encodeURIComponent(direccion)}`;

/** Por debajo de esta proporción (ancho / alto) la pantalla es «cuadrada» y se usa la colocación de iPad. */
const PROPORCION_IPAD = 1.65; // tele 16:9 = 1,78; iPad 4:3 con la barra de Safari ≈ 1,57

function useFormato(elegido: FormatoPantalla | undefined): 'tele' | 'ipad' {
  const [proporcion, setProporcion] = useState(() => innerWidth / innerHeight);
  useEffect(() => {
    const medir = () => setProporcion(innerWidth / innerHeight);
    addEventListener('resize', medir);
    return () => removeEventListener('resize', medir);
  }, []);
  if (elegido === 'tele' || elegido === 'ipad') return elegido;
  return proporcion < PROPORCION_IPAD ? 'ipad' : 'tele';
}

function usePrevio<T>(valor: T): T | undefined {
  const ref = useRef<T | undefined>(undefined);
  const anterior = ref.current;
  useEffect(() => {
    ref.current = valor;
  });
  return anterior;
}

/**
 * Dirección para el QR. `sinLlave` es true si el servidor no deja leer la Pantalla: 403 si la llave ya no vale
 * (se reinició el juego) y 404 si se abrió por la wifi sin el enlace del QR (en ese puerto no hay rutas de Control).
 */
function useDireccion(): { url: string | null; sinLlave: boolean } {
  const [url, setUrl] = useState<string | null>(null);
  const [sinLlave, setSinLlave] = useState(false);
  useEffect(() => {
    let vivo = true;
    const leer = async () => {
      try {
        // En el Mac, consumir=0: Pantalla lee la dirección sin llevarse el aviso de cambio de IP que es para Control.
        const respuesta = await fetch(RUTA_RED);
        if (!vivo) return;
        setSinLlave(respuesta.status === 403 || respuesta.status === 404);
        if (respuesta.ok) setUrl(((await respuesta.json()) as { url: string | null }).url);
      } catch {
        /* sin servidor: se reintenta */
      }
    };
    void leer();
    const id = setInterval(leer, 3000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, []);
  return { url, sinLlave };
}

function App() {
  const { datos, recibidoEn, conectado } = useConexion<MensajePantallaConFormato>(urlWs('/ws/pantalla', LLAVE ? { llave: LLAVE } : {}));
  const cuenta = useCuenta(datos?.reloj, recibidoEn);
  const { url: direccion, sinLlave } = useDireccion();
  const formato = useFormato(datos?.formato);
  const [sonando, setSonando] = useState(false);
  const [ajustes, setAjustes] = useState(leerAjustes);
  const [revelada, setRevelada] = useState(true);
  // La intro se ve una vez por apertura de la Pantalla; "Ver la intro" la repite.
  const [verIntro, setVerIntro] = useState(() => hayIntro && sessionStorage.getItem('ruleta.intro.vista') !== '1');
  const terminarIntro = useCallback(() => { sessionStorage.setItem('ruleta.intro.vista', '1'); setVerIntro(false); }, []);
  const [animarGiro, setAnimarGiro] = useState(false);
  const revelado = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const fase = datos?.fase;
  const faseAntes = usePrevio(fase);
  const segundosAntes = usePrevio(cuenta.segundos);
  const agotadoAntes = usePrevio(cuenta.agotado);

  // Ajustes de sonido compartidos con Control (misma carpeta de datos del navegador).
  useEffect(() => {
    const alCambiar = (e: StorageEvent) => {
      if (e.key === 'ruleta.sonido') {
        sonidos.recargarAjustes();
        setAjustes(leerAjustes());
      }
    };
    window.addEventListener('storage', alCambiar);
    return () => window.removeEventListener('storage', alCambiar);
  }, []);

  // Atajo M: silenciar.
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'm' || e.metaKey || e.ctrlKey) return;
      const nuevo = { ...leerAjustes(), silencio: !leerAjustes().silencio };
      guardarAjustes(nuevo);
      sonidos.recargarAjustes();
      setAjustes(nuevo);
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, []);

  // Sonidos y revelado de la prueba según las transiciones de fase.
  useEffect(() => {
    if (!datos || faseAntes === fase) return;
    if (fase === 'GIRANDO' && faseAntes === 'TURNO') {
      setAnimarGiro(true);
      setRevelada(false);
      sonidos.reproducir('giro');
      // Va en una referencia: este efecto se repite al redibujar y su limpieza cancelaría el aviso.
      clearTimeout(revelado.current);
      revelado.current = setTimeout(() => setRevelada(true), DURACION_GIRO_MS);
      return;
    }
    clearTimeout(revelado.current);
    setAnimarGiro(false);
    setRevelada(true);
    if (fase === 'SOLUCION' && faseAntes !== undefined) {
      sonidos.reproducir(datos.resultado === 'acierto' ? 'acierto' : 'fallo');
    }
    if (fase === 'FINAL' && faseAntes !== undefined) sonidos.reproducir('victoria');
  }, [fase, faseAntes, datos]);

  // Últimos 5 segundos y aviso de fin.
  useEffect(() => {
    if (!cuenta.corriendo || cuenta.segundos === segundosAntes) return;
    if (cuenta.segundos >= 1 && cuenta.segundos <= 5) sonidos.reproducir('tic');
  }, [cuenta.segundos, cuenta.corriendo, segundosAntes]);
  useEffect(() => {
    if (cuenta.agotado && !agotadoAntes) sonidos.reproducir('fin');
  }, [cuenta.agotado, agotadoAntes]);

  const activarSonido = async () => setSonando(await sonidos.desbloquear());

  if (sinLlave) {
    return (
      <main className="pantalla" style={{ placeContent: 'center', textAlign: 'center' }}>
        <style>{CSS_PANTALLA}</style>
        <p className="grande" style={{ fontSize: '2.4em' }}>{LLAVE ? 'Esta pantalla necesita la llave nueva' : 'Abre la Pantalla con el QR del DJ'}</p>
        <p style={{ fontSize: '1.3em', maxWidth: 'none' }}>
          {LLAVE ? 'El juego se ha reiniciado. ' : ''}En el Mac, ve a Ajustes → Pantalla, elige «iPad» y escanea el QR con este iPad.
        </p>
      </main>
    );
  }
  if (!datos) return <main className="pantalla"><p className="grande" style={{ fontSize: '3em' }}>{conectado ? 'Cargando…' : 'Conectando con La Ruleta…'}</p></main>;

  const info = datos.prueba ? INFO_PRUEBA[datos.prueba] : null;
  const enTurno = datos.equipos.find((e) => e.id === datos.equipoEnTurnoId);
  const colorTurno = enTurno ? colorDeEquipo(enTurno.id) : null;
  const ultimos = cuenta.corriendo && cuenta.segundos >= 1 && cuenta.segundos <= 5;
  const total = datos.ajustePrueba?.segundos ?? 1;

  return (
    <div className={`pantalla ${formato}`}>
      <style>{CSS_PANTALLA}</style>
      {verIntro && datos.fase === 'INICIO' && <Intro alTerminar={terminarIntro} />}
      <div className="adorno">{datos.fase === 'INICIO' || datos.fase === 'FINAL' ? <Belen /> : <Guirnalda />}</div>

      <header className="cabecera">
        <h1 className="grande" style={{ fontSize: '1.5em' }}>La ruleta musical de los Rapallo</h1>
        <div className="fila">
          {datos.fase !== 'INICIO' && datos.fase !== 'FINAL' && <span className="etiqueta">{datos.desempate ? 'Desempate' : `Ronda ${datos.ronda} de ${datos.totalRondas}`}</span>}
          {!conectado && <span className="etiqueta" style={{ background: '#b3202a', color: '#fff' }} role="status">Sin conexión</span>}
          {hayIntro && datos.fase === 'INICIO' && <button className="peque sec" onClick={() => setVerIntro(true)}>Ver la intro</button>}
          {!sonando && <button className="peque" onClick={activarSonido}>Activar sonido</button>}
          {sonando && ajustes.silencio && <span className="etiqueta">Sonido apagado (M)</span>}
        </div>
      </header>

      <main className="escena">
        {datos.fase === 'INICIO' && <Entrada datos={datos} direccion={direccion} />}

        {(datos.fase === 'TURNO' || datos.fase === 'GIRANDO') && enTurno && colorTurno && (
          <div className="giro">
            <div className="centro" style={{ display: 'grid', gap: '0.6em' }}>
              <p className="etiqueta" style={{ justifySelf: 'center' }}>Le toca a</p>
              <h2 className="grande" style={{ fontSize: '3.2em', background: colorTurno.fondo, color: colorTurno.tinta, borderRadius: '0.3em', padding: '0.1em 0.4em' }}>{enTurno.nombre}</h2>
              <div style={{ justifySelf: 'center', transform: 'scale(1.4)', margin: '0.6em 0' }}>
                <Avatares jugadores={datos.jugadores} equipoId={enTurno.id} max={8} />
              </div>
              {datos.fase === 'TURNO' && <p style={{ fontSize: '1.4em', fontWeight: 800 }}>¡Girad la ruleta desde el móvil!</p>}
              {datos.fase === 'GIRANDO' && revelada && info && (
                <p className="grande" style={{ fontSize: '2.4em', background: info.color, color: info.tinta, borderRadius: '0.3em', padding: '0.1em 0.5em' }}>
                  {info.nombre}
                </p>
              )}
              {datos.fase === 'GIRANDO' && !revelada && <p style={{ fontSize: '1.4em' }}>…</p>}
            </div>
            <Ruleta pruebas={datos.pruebasActivas} objetivo={datos.fase === 'GIRANDO' ? datos.prueba : null} animar={animarGiro} />
          </div>
        )}

        {datos.fase === 'PRUEBA' && info && (
          <div className={`prueba${datos.trio ? ' con-trio' : ''}`} style={{ background: info.color, color: info.tinta }}>
            <div className="fila" style={{ justifyContent: 'space-between', width: '100%' }}>
              <h2 className="grande" style={{ fontSize: '2.6em' }}>{info.nombre}</h2>
              <span className="etiqueta" style={{ background: '#fff8e8', color: '#1d1712', boxShadow: 'inset 0 0 0 2px #1d1712' }}>
                {`Responde ${enTurno?.nombre}`}
              </span>
            </div>
            <p className="descripcion">{info.descripcion}</p>
            {/* Con tres canciones el reloj va a su lado: una debajo de otra no caben en 1080 de alto. */}
            <div className="cuerpo">
              <div className={`reloj reloj-prueba${ultimos ? ' urgente' : ''}`} role="timer" aria-live="off">{cuenta.segundos}</div>
              {datos.trio && <div className="lista"><ListaCanciones canciones={datos.trio} /></div>}
            </div>
            <div className="barra" aria-hidden="true"><i style={{ width: `${Math.min(100, (cuenta.ms / (total * 1000)) * 100)}%` }} /></div>
            <p className="nota" style={{ fontSize: '1em' }}>{info.valida === 'dj' ? 'Se responde en voz alta; valida el DJ.' : 'Se responde desde el móvil.'} Vale {datos.ajustePrueba?.puntos} {datos.ajustePrueba?.puntos === 1 ? 'punto' : 'puntos'}.</p>
          </div>
        )}

        {datos.fase === 'SOLUCION' && <Solucion datos={datos} />}
        {datos.fase === 'FINAL' && <Final datos={datos} />}

        {datos.pausado && <div className="velo" role="status"><span className="grande">PAUSA</span></div>}
      </main>

      {datos.fase !== 'INICIO' && datos.fase !== 'FINAL' && (
        <aside className="lateral" aria-label="Marcador">
          <Marcador equipos={datos.equipos} enTurno={datos.equipoEnTurnoId} jugadores={datos.jugadores} />
        </aside>
      )}
    </div>
  );
}

function Entrada({ datos, direccion }: { datos: MensajePantalla; direccion: string | null }) {
  const total = datos.jugadores.length;
  const dentro = datos.jugadores.filter((j) => j.conMovil).length;
  return (
    <div className="entrada">
      <div className="centro" style={{ display: 'grid', gap: '0.4em', justifyItems: 'center' }}>
        <h2 className="grande" style={{ fontSize: '2.4em' }}>Escanea y elige quién eres</h2>
        <img src={rutaQr(datos.codigo, direccion ?? '')} alt={`Código QR para entrar a la partida. Dirección ${direccion ?? ''}, código ${datos.codigo}`} style={{ width: '11.5em', height: '11.5em', background: '#fff', borderRadius: '0.6em', padding: '0.4em' }} />
        <p style={{ fontSize: '1.2em', margin: 0 }}>
          o abre <b>{direccion ? direccion.replace('http://', '') : 'Sin red: conecta el Mac a la wifi'}</b>
        </p>
        <p className="fila centro" style={{ fontSize: '1.2em', margin: 0 }}>
          Código de la sala
          <b style={{ fontSize: '1.7em', letterSpacing: '0.12em', background: '#fff8e8', color: '#b3202a', borderRadius: '0.25em', padding: '0 0.35em' }}>{datos.codigo}</b>
        </p>
        {!datos.entradaAbierta && <p className="aviso">La entrada está cerrada.</p>}
      </div>
      <div style={{ display: 'grid', gap: '0.5em', alignContent: 'start' }}>
        <h2 className="grande" style={{ fontSize: '2em' }}>{dentro === 0 ? 'Todavía no ha entrado nadie' : `Han entrado ${dentro} de ${total}`}</h2>
        {datos.equipos.map((e) => {
          const estilo: Estilo = { '--t': colorDeEquipo(e.id).fondo };
          const gente = datos.jugadores.filter((j) => j.equipoId === e.id);
          return (
            <div key={e.id} className="eq" style={{ ...estilo, fontSize: '1em' }}>
              <div>
                <b style={{ fontSize: '1.2em' }}>{e.nombre}</b>
                <div className="nota" style={{ fontSize: '0.8em' }}>{gente.map((g) => g.nombre).join(', ') || 'Sin jugadores todavía'}</div>
              </div>
              <Avatares jugadores={datos.jugadores} equipoId={e.id} max={4} />
            </div>
          );
        })}
        {datos.jugadores.some((j) => j.equipoId === '') && (
          <p style={{ margin: 0, maxWidth: 'none' }}><b>Sin equipo todavía:</b> {datos.jugadores.filter((j) => j.equipoId === '').map((j) => j.nombre).join(', ')}</p>
        )}
      </div>
    </div>
  );
}

function Solucion({ datos }: { datos: MensajePantalla }) {
  const turno = datos.equipos.find((e) => e.id === datos.equipoEnTurnoId)?.nombre ?? '';
  const bien = datos.resultado === 'acierto';
  const textos: Record<string, string> = {
    acierto: `¡${turno} acierta!`,
    fallo: `${turno} falla`,
  };
  return (
    <div className="centro" style={{ display: 'grid', gap: '0.4em', justifyItems: 'center' }}>
      <p className="grande" style={{ fontSize: '3.4em', color: bien ? '#ffd968' : '#ffb3b3' }}>{bien ? '✔ ' : '✘ '}{datos.resultado ? textos[datos.resultado] : ''}</p>
      {datos.solucion && (
        <div className="disco-solucion">
          <p className="reloj" style={{ fontSize: '5em' }}>{datos.solucion.anio}</p>
          <p className="grande" style={{ fontSize: '2.6em' }}>{datos.solucion.titulo}</p>
          <p style={{ fontSize: '1.8em', margin: 0 }}>{datos.solucion.artista}</p>
        </div>
      )}
      {datos.solucionOrden && (
        <div style={{ width: 'min(100%, 30em)', fontSize: '1.3em' }}>
          <ListaCanciones canciones={datos.solucionOrden} />
        </div>
      )}
      {bien && <Confeti cantidad={40} />}
    </div>
  );
}

function Final({ datos }: { datos: MensajePantalla }) {
  const ganadores = datos.equipos.filter((e) => datos.ganadores.includes(e.id));
  // Dos columnas (ganador | marcador): apilado todo en una no cabía ni en la tele ni en el iPad.
  return (
    <div className="final">
      <Confeti cantidad={110} />
      <div className="ganadores">
        <h2 className="grande titulo-final">{ganadores.length > 1 ? '¡Ganan a la vez!' : '¡Equipo ganador!'}</h2>
        {ganadores.map((g) => {
          const color = colorDeEquipo(g.id);
          return (
            <div key={g.id} className="ganador">
              <p className="grande nombre-ganador" style={{ background: color.fondo, color: color.tinta }}>{g.nombre}</p>
              <div className="avatares-ganador"><Avatares jugadores={datos.jugadores} equipoId={g.id} max={10} /></div>
              <p className="gente-ganador">{datos.jugadores.filter((j) => j.equipoId === g.id).map((j) => j.nombre).join(' · ')}</p>
              <p className="grande puntos-ganador">{g.puntos} {g.puntos === 1 ? 'punto' : 'puntos'}</p>
            </div>
          );
        })}
        {datos.empate === 'pendiente' && <p className="aviso" style={{ fontSize: '1.2em' }}>Empate: el DJ decide cómo desempatar.</p>}
      </div>
      <div className="marcador-final"><Marcador equipos={datos.equipos} enTurno={null} jugadores={datos.jugadores} /></div>
    </div>
  );
}

const CSS_PANTALLA = `
  .pantalla { min-height: 100vh; font-size: clamp(16px, 1.6vw, 34px); padding: 0.8em 1.2em; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 20em); grid-template-rows: auto auto 1fr; gap: 0.8em; }
  .pantalla > .adorno { grid-column: 1 / -1; margin: -0.8em -1.2em 0; }
  .pantalla > .adorno .belen { height: 7.5em; }
  .pantalla > .cabecera { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; gap: 1em; }
  .pantalla > .escena { position: relative; display: grid; align-content: center; justify-items: center; min-height: 0; grid-column: 1; }
  .pantalla > .lateral { grid-column: 2; align-self: start; }
  .pantalla:not(:has(.lateral)) { grid-template-columns: minmax(0, 1fr); }
  .etiqueta { background: var(--red); color: #fff; border-radius: 99px; padding: 0.15em 0.8em; font-weight: 800; }
  .giro { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.5em; align-items: center; width: 100%; }
  .giro .ruleta { width: min(100%, 24em); justify-self: center; }
  .entrada { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 2em; align-items: start; width: 100%; }
  .entrada .eq { padding: 0.35em 0.7em; }
  .prueba { width: 100%; border-radius: 0.8em; padding: 0.8em 1.2em; display: grid; gap: 0.4em; justify-items: center; text-align: center; }
  .prueba .reloj.urgente { color: #fff; background: #b3202a; border-radius: 0.2em; padding: 0 0.3em; }
  .disco-solucion { background: #fff8e8; color: #1d1712; border-radius: 1em; padding: 0.6em 1.4em; border: 0.12em solid #e9b949; max-width: 90%; }
  .disco-solucion p { margin: 0; max-width: none; }
  .velo { position: absolute; inset: 0; background: #08261ce0; display: grid; place-items: center; color: #ffd968; font-size: 6em; border-radius: 0.5em; z-index: 10; }
  .pantalla .eq .grande { font-size: 1.6em; }
  .prueba .descripcion { font-size: 1.6em; font-weight: 700; margin: 0; }
  .prueba .cuerpo { display: grid; justify-items: center; align-items: center; width: 100%; }
  .prueba .reloj-prueba { font-size: 9em; }
  .prueba.con-trio .cuerpo { grid-template-columns: auto minmax(0, 1fr); gap: 0.4em 1.2em; }
  .prueba.con-trio .reloj-prueba { font-size: 7em; min-width: 2ch; text-align: center; }
  .prueba .lista { width: 100%; display: grid; justify-items: center; font-size: 1.1em; }

  .final { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 1.5em; align-items: center; width: 100%; }
  .final .ganadores { display: grid; gap: 0.4em; justify-items: center; text-align: center; }
  .final .titulo-final { font-size: 3em; }
  .final .ganador { display: grid; gap: 0.3em; justify-items: center; }
  .final .nombre-ganador { font-size: 4em; border-radius: 0.25em; padding: 0 0.4em; margin: 0; }
  .final .avatares-ganador { transform: scale(1.4); margin: 0.4em 0; }
  .final .gente-ganador { font-size: 1.4em; margin: 0; max-width: 24em; }
  .final .puntos-ganador { font-size: 2em; margin: 0; }
  .final .marcador-final { width: 100%; max-width: 26em; justify-self: center; }

  /* ---------- Formato iPad (4:3) ----------
   * El marcador pasa de columna lateral a franja de abajo: en 4:3 sobra alto y falta ancho, y la columna se
   * comía un tercio. Así la escena usa todo el ancho y la letra puede ser más grande. La letra se calcula
   * también por el alto (vh) para que nada se salga por abajo. */
  .pantalla.ipad {
    font-size: clamp(16px, min(2.05vw, 2.85vh), 30px);
    height: 100dvh; min-height: 0; overflow: hidden;
    padding: 0.5em 0.9em 0.7em; gap: 0.5em;
    grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr) auto;
  }
  .pantalla.ipad > .adorno { margin: -0.5em -0.9em 0; }
  .pantalla.ipad > .adorno .guirnalda { height: clamp(50px, 6vw, 90px); }
  .pantalla.ipad > .adorno .belen { height: 5em; }
  .pantalla.ipad > .cabecera h1 { font-size: 1.3em !important; }
  .pantalla.ipad > .lateral { grid-column: 1; grid-row: 4; align-self: end; }
  .pantalla.ipad > .lateral [role='list'] { grid-template-columns: repeat(auto-fit, minmax(8.5em, 1fr)); gap: 0.4em !important; }
  .pantalla.ipad > .lateral .eq { padding: 0.25em 0.6em; border-left-width: 0.45em; gap: 0 0.4em; }
  .pantalla.ipad > .lateral .eq .nota { display: none; }
  .pantalla.ipad > .lateral .eq .av { width: 1.9em; height: 1.9em; font-size: 0.7em; border-width: 2px; }
  .pantalla.ipad > .lateral .eq .grande { font-size: 1.5em; }
  .pantalla.ipad .giro { grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr); gap: 1em; }
  .pantalla.ipad .giro .ruleta { width: min(100%, 20em, 56vh); }
  .pantalla.ipad .prueba { padding: 0.6em 1em; gap: 0.3em; }
  .pantalla.ipad .prueba .descripcion { font-size: 1.3em; }
  .pantalla.ipad .prueba .reloj-prueba { font-size: 7em; }
  .pantalla.ipad .prueba.con-trio .reloj-prueba { font-size: 5.5em; }
  .pantalla.ipad .prueba .lista { font-size: 1em; }
  .pantalla.ipad .entrada { gap: 1.2em; }
  .pantalla.ipad .entrada img { width: 9.5em !important; height: 9.5em !important; }
  .pantalla.ipad .disco-solucion p.reloj { font-size: 3.6em !important; }
  .pantalla.ipad .final { gap: 1em; }
  .pantalla.ipad .final .titulo-final { font-size: 2.4em; }
  .pantalla.ipad .final .nombre-ganador { font-size: 3em; }
  .pantalla.ipad .final .avatares-ganador { transform: scale(1.2); }
  .pantalla.ipad .final .gente-ganador { font-size: 1.15em; }
  .pantalla.ipad .final .puntos-ganador { font-size: 1.6em; }
  .pantalla.ipad .final .eq { padding: 0.3em 0.6em; }
  .pantalla.ipad .final .eq .av { width: 1.6em; height: 1.6em; font-size: 0.6em; }
`;

createRoot(document.getElementById('raiz')!).render(<StrictMode><App /></StrictMode>);
