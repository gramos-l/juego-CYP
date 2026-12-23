import { StrictMode, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import type { MensajePantalla } from '../../servidor/juego';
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
 * Pantalla para la tele (1920 × 1080, se lee a 3 metros). Es una ventana del propio Mac:
 * se arrastra a la tele ampliada y se pone a pantalla completa. Nunca recibe la solución
 * antes de tiempo: el servidor no se la manda.
 */

const sonidos = new Sonidos();

type Estilo = CSSProperties & { '--t'?: string };

function usePrevio<T>(valor: T): T | undefined {
  const ref = useRef<T | undefined>(undefined);
  const anterior = ref.current;
  useEffect(() => {
    ref.current = valor;
  });
  return anterior;
}

function useDireccion(): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    const leer = async () => {
      try {
        // consumir=0: Pantalla lee la dirección sin llevarse el aviso de cambio de IP que es para Control.
        const r = (await (await fetch('/api/control/red?consumir=0')).json()) as { url: string | null };
        if (vivo) setUrl(r.url);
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
  return url;
}

function App() {
  const { datos, recibidoEn, conectado } = useConexion<MensajePantalla>(urlWs('/ws/pantalla'));
  const cuenta = useCuenta(datos?.reloj, recibidoEn);
  const direccion = useDireccion();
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
      sonidos.reproducir(datos.resultado === 'acierto' || datos.resultado === 'robo' ? 'acierto' : 'fallo');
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

  if (!datos) return <main className="pantalla"><p className="grande" style={{ fontSize: '3em' }}>{conectado ? 'Cargando…' : 'Conectando con La Ruleta…'}</p></main>;

  const info = datos.prueba ? INFO_PRUEBA[datos.prueba] : null;
  const enTurno = datos.equipos.find((e) => e.id === datos.equipoEnTurnoId);
  const colorTurno = enTurno ? colorDeEquipo(enTurno.id) : null;
  const ultimos = cuenta.corriendo && cuenta.segundos >= 1 && cuenta.segundos <= 5;
  const total = datos.ajustePrueba?.segundos ?? 1;
  const ladron = datos.equipos.find((e) => e.id === datos.ladronId);

  return (
    <div className="pantalla">
      <style>{CSS_PANTALLA}</style>
      {verIntro && datos.fase === 'INICIO' && <Intro alTerminar={terminarIntro} />}
      <div className="adorno">{datos.fase === 'INICIO' || datos.fase === 'FINAL' ? <Belen /> : <Guirnalda />}</div>

      <header className="cabecera">
        <h1 className="grande" style={{ fontSize: '1.5em' }}>La ruleta de Carmencita y Pepe</h1>
        <div className="fila">
          {datos.fase !== 'INICIO' && datos.fase !== 'FINAL' && <span className="etiqueta">Ronda {datos.ronda} de {datos.totalRondas}</span>}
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
                  <span aria-hidden="true">{info.icono}</span> {info.nombre}
                </p>
              )}
              {datos.fase === 'GIRANDO' && !revelada && <p style={{ fontSize: '1.4em' }}>…</p>}
            </div>
            <Ruleta pruebas={datos.pruebasActivas} objetivo={datos.fase === 'GIRANDO' ? datos.prueba : null} animar={animarGiro} />
          </div>
        )}

        {(datos.fase === 'PRUEBA' || datos.fase === 'ROBANDO') && info && (
          <div className="prueba" style={{ background: info.color, color: info.tinta }}>
            <div className="fila" style={{ justifyContent: 'space-between', width: '100%' }}>
              <h2 className="grande" style={{ fontSize: '2.6em' }}><span aria-hidden="true">{info.icono}</span> {info.nombre}</h2>
              <span className="etiqueta" style={{ background: '#fff8e8', color: '#1d1712', boxShadow: 'inset 0 0 0 2px #1d1712' }}>
                {datos.fase === 'ROBANDO' ? `Roba ${ladron?.nombre}` : `Responde ${enTurno?.nombre}`}
              </span>
            </div>
            <p style={{ fontSize: '1.6em', fontWeight: 700 }}>{info.descripcion}</p>
            <div className={`reloj${ultimos ? ' urgente' : ''}`} role="timer" aria-live="off" style={{ fontSize: '9em' }}>{cuenta.segundos}</div>
            <div className="barra" aria-hidden="true"><i style={{ width: `${Math.min(100, (cuenta.ms / (total * 1000)) * 100)}%` }} /></div>
            {datos.trio && (
              <div style={{ width: '100%', display: 'grid', justifyItems: 'center', fontSize: '1.1em' }}>
                <ListaCanciones canciones={datos.trio} />
              </div>
            )}
            <p className="nota" style={{ fontSize: '1em' }}>{info.valida === 'dj' ? 'Se responde en voz alta; valida el DJ.' : 'Se responde desde el móvil.'} Vale {datos.ajustePrueba?.puntos} {datos.ajustePrueba?.puntos === 1 ? 'punto' : 'puntos'}.</p>
          </div>
        )}

        {datos.fase === 'ROBO' && (
          <div className="centro" style={{ display: 'grid', gap: '0.5em' }}>
            <h2 className="grande" style={{ fontSize: '3.6em' }}>{enTurno?.nombre} ha fallado</h2>
            <p className="grande" style={{ fontSize: '4.6em', color: '#ffd968' }}>¿Quién roba?</p>
            <p style={{ fontSize: '1.5em' }}>Pulsad «Robar» en el móvil. Vale {datos.config.puntosRobo} {datos.config.puntosRobo === 1 ? 'punto' : 'puntos'}.</p>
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
        <img src={`/api/control/qr.svg?c=${datos.codigo}&d=${encodeURIComponent(direccion ?? '')}`} alt={`Código QR para entrar a la partida. Dirección ${direccion ?? ''}, código ${datos.codigo}`} style={{ width: '11.5em', height: '11.5em', background: '#fff', borderRadius: '0.6em', padding: '0.4em' }} />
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
  const ladron = datos.equipos.find((e) => e.id === datos.ladronId)?.nombre ?? '';
  const bien = datos.resultado === 'acierto' || datos.resultado === 'robo';
  const textos: Record<string, string> = {
    acierto: `¡${turno} acierta!`,
    fallo: `${turno} falla`,
    robo: `¡${ladron} se lo lleva!`,
    'robo-fallido': `${ladron} falla el robo`,
    'nadie-roba': `${turno} falla y nadie roba`,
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
  return (
    <div className="centro" style={{ display: 'grid', gap: '0.5em', justifyItems: 'center' }}>
      <Confeti cantidad={110} />
      <h2 className="grande" style={{ fontSize: '3.4em' }}>{ganadores.length > 1 ? '¡Ganan a la vez!' : '¡Equipo ganador!'}</h2>
      {ganadores.map((g) => {
        const color = colorDeEquipo(g.id);
        return (
          <div key={g.id} style={{ display: 'grid', gap: '0.3em', justifyItems: 'center' }}>
            <p className="grande" style={{ fontSize: '4.6em', background: color.fondo, color: color.tinta, borderRadius: '0.25em', padding: '0 0.4em' }}>{g.nombre}</p>
            <div style={{ transform: 'scale(1.5)', margin: '0.5em 0' }}><Avatares jugadores={datos.jugadores} equipoId={g.id} max={10} /></div>
            <p style={{ fontSize: '1.6em', margin: 0 }}>{datos.jugadores.filter((j) => j.equipoId === g.id).map((j) => j.nombre).join(' · ')}</p>
            <p className="grande" style={{ fontSize: '2em' }}>{g.puntos} puntos</p>
          </div>
        );
      })}
      {datos.empate === 'pendiente' && <p className="aviso" style={{ fontSize: '1.4em' }}>Empate: el DJ decide cómo desempatar.</p>}
      <div style={{ width: 'min(100%, 28em)' }}><Marcador equipos={datos.equipos} enTurno={null} jugadores={datos.jugadores} /></div>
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
`;

createRoot(document.getElementById('raiz')!).render(<StrictMode><App /></StrictMode>);
