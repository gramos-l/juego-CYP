import { useCallback, useEffect, useRef, useState } from 'react';
import type { MensajeControl } from '../../servidor/juego';
import { Marcador } from '../compartido/componentes';
import { colorDeEquipo } from '../compartido/equipos';
import { INFO_PRUEBA } from '../compartido/pruebas';
import type { Cuenta } from '../compartido/tiempo';
import { accion, deshacer, enviar, obtener } from './api';
import { MandoSpotify } from './Spotify';

interface Props {
  datos: MensajeControl;
  cuenta: Cuenta;
  mostrarSiempre: boolean;
  avisar: (texto: string) => void;
  alAbrirAjustes: () => void;
}

/** Tipos de <input> que no se escriben: un deslizador, una casilla o un botón no deben bloquear los atajos. */
const INPUTS_SIN_TEXTO = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file']);

/** ¿Está el foco en un campo donde se escribe? Los atajos no deben actuar mientras se escribe. */
export function escribiendo(destino: EventTarget | null): boolean {
  const el = destino as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return !INPUTS_SIN_TEXTO.has((el as HTMLInputElement).type);
  return el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

export function Partida({ datos, cuenta, mostrarSiempre, avisar, alAbrirAjustes }: Props) {
  const [mirando, setMirando] = useState(false);
  // Ordena por fecha: enseña al DJ el trío ya ordenado, con sus años, para comprobarlo de un vistazo.
  const [verSolucion, setVerSolucion] = useState(false);
  const info = datos.prueba ? INFO_PRUEBA[datos.prueba] : null;
  const enTurno = datos.equipos.find((e) => e.id === datos.equipoEnTurnoId);
  const verCancion = mostrarSiempre || mirando;

  const hacer = useCallback(
    async (a: Record<string, unknown>) => {
      const r = await accion(a);
      if (!r.ok) avisar(r.error);
      else if ('avisoSpotify' in r && typeof r.avisoSpotify === 'string') avisar(r.avisoSpotify);
    },
    [avisar],
  );
  const juzgar = useCallback(
    (acierto: boolean) => {
      if (datos.fase === 'PRUEBA') void hacer({ tipo: 'responder', respuesta: { tipo: 'dj', acierto } });
      else if (datos.fase === 'ROBANDO') void hacer({ tipo: 'responderRobo', respuesta: { tipo: 'dj', acierto } });
    },
    [datos.fase, hacer],
  );
  const alternarReloj = useCallback(async () => {
    if (datos.pausado) return void hacer({ tipo: 'reanudar' });
    if (datos.reloj.estado === 'corriendo') return void hacer({ tipo: 'pausar' });
    if (datos.reloj.estado === 'pausado') await enviar('/api/control/tiempo/reanudar'); // tras recuperar una partida
  }, [datos.pausado, datos.reloj.estado, hacer]);

  // Atajos: espacio, G, A, F, S, V (mantener) y Cmd+Z. No actúan al escribir en un campo.
  const ultimo = useRef({ datos, juzgar, hacer, alternarReloj, avisar });
  ultimo.current = { datos, juzgar, hacer, alternarReloj, avisar };
  useEffect(() => {
    const alPulsar = (e: KeyboardEvent) => {
      if (escribiendo(e.target)) return;
      const { datos: d, juzgar: j, hacer: h, alternarReloj: r, avisar: av } = ultimo.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void deshacer().then((res) => !res.ok && av(res.error));
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.key === ' ') {
        e.preventDefault();
        void r();
      } else if (k === 'g' && d.fase === 'TURNO') void h({ tipo: 'girar' });
      else if (k === 'a' && (d.fase === 'PRUEBA' || d.fase === 'ROBANDO')) j(true);
      else if (k === 'f' && (d.fase === 'PRUEBA' || d.fase === 'ROBANDO')) j(false);
      else if (k === 's' && d.fase === 'SOLUCION') void h({ tipo: 'siguiente' });
      else if (k === 'v' && !e.repeat) setMirando(true);
    };
    const alSoltar = (e: KeyboardEvent) => e.key.toLowerCase() === 'v' && setMirando(false);
    window.addEventListener('keydown', alPulsar);
    window.addEventListener('keyup', alSoltar);
    return () => {
      window.removeEventListener('keydown', alPulsar);
      window.removeEventListener('keyup', alSoltar);
    };
  }, []);

  /** La música de la prueba suena desde que empieza hasta la solución: si suena otra cosa, el mando avisa. */
  const enPrueba = ['PRUEBA', 'ROBO', 'ROBANDO', 'SOLUCION'].includes(datos.fase);

  const idCancion = datos.cancionOculta ? Number(datos.cancionOculta.id.replace(/^c/, '')) : null;
  const [tieneAudio, setTieneAudio] = useState(false);
  const [volumen, setVolumen] = useState(() => Number(localStorage.getItem('ruleta.musica.volumen') ?? '0.8'));
  const reproductor = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    setTieneAudio(false);
    if (idCancion === null) return;
    let vivo = true;
    // El audio solo se pide si la canción lo tiene; sin él, se queda el enlace de Spotify.
    void fetch(`/api/control/musica/audio?id=${idCancion}`, { method: 'GET', headers: { range: 'bytes=0-0' } }).then((r) => vivo && setTieneAudio(r.status === 200 || r.status === 206));
    return () => {
      vivo = false;
    };
  }, [idCancion]);
  useEffect(() => {
    if (reproductor.current) reproductor.current.volume = volumen;
    localStorage.setItem('ruleta.musica.volumen', String(volumen));
  }, [volumen, tieneAudio]);

  const ultimos = cuenta.corriendo && cuenta.segundos >= 1 && cuenta.segundos <= 5;

  return (
    <div className="partida">
      <style>{CSS}</style>

      <section className="tarjeta turno" aria-labelledby="t-turno">
        <h2 id="t-turno" className="grande" style={{ fontSize: 26 }}>{titulo(datos)}</h2>
        {enTurno && datos.fase !== 'INICIO' && datos.fase !== 'FINAL' && (
          <p className="etiqueta" style={{ background: colorDeEquipo(enTurno.id).fondo }}>
            {enTurno.nombre} · ronda {datos.ronda}/{datos.totalRondas}
          </p>
        )}
        {info && (
          <p className="etiqueta" style={{ background: info.color, color: info.tinta }}>
            {info.nombre} · {datos.ajustePrueba?.puntos} {datos.ajustePrueba?.puntos === 1 ? 'pt' : 'pts'}
          </p>
        )}

        {datos.cancionOculta && (
          <div className="cancion" aria-live="polite">
            {verCancion ? (
              <>
                <span className="grande" style={{ fontSize: 34 }}>{datos.cancionOculta.anio}</span>
                <b>{datos.cancionOculta.titulo}</b>
                <span>{datos.cancionOculta.artista}</span>
              </>
            ) : (
              <span className="grande" style={{ fontSize: 28 }}>Canción oculta</span>
            )}
            <div className="fila">
              <button
                className="sec peque"
                onPointerDown={() => setMirando(true)}
                onPointerUp={() => setMirando(false)}
                onPointerLeave={() => setMirando(false)}
                onPointerCancel={() => setMirando(false)}
                onContextMenu={(e) => e.preventDefault()}
                aria-pressed={mirando}
                style={{ touchAction: 'none', userSelect: 'none' }}
              >
                Mantén para ver (V)
              </button>
              <button className="sec peque" onClick={async () => {
                const c = datos.cancionOculta;
                if (!c) return;
                const r = await enviar('/api/control/boda/apuntar', { titulo: c.titulo, artista: c.artista });
                avisar(r.ok ? 'Apuntada para la boda.' : r.error);
              }}>Apuntar para la boda</button>
              {(datos.fase === 'GIRANDO' || datos.fase === 'PRUEBA') && (
                <button className="sec peque" onClick={() => void hacer({ tipo: 'cambiarCancion' })}>Cambiar canción</button>
              )}
            </div>
            <MandoSpotify canciones={[datos.cancionOculta]} enPrueba={enPrueba} avisar={avisar} />
            {tieneAudio && idCancion !== null && (
              <div className="fila">
                <audio ref={reproductor} controls preload="none" src={`/api/control/musica/audio?id=${idCancion}`} aria-label="Audio propio de la canción" style={{ flex: '1 1 200px' }} />
                <label className="fila">Volumen<input type="range" min={0} max={1} step={0.05} value={volumen} onChange={(e) => setVolumen(Number(e.target.value))} style={{ width: 90 }} /></label>
              </div>
            )}
            <p className="nota">Spotify enseña el título de la canción: déjalo en la pantalla del Mac, no en la tele.</p>
          </div>
        )}

        {datos.trioOculto && (
          <div className="cancion" aria-live="polite">
            <span className="grande" style={{ fontSize: 24 }}>Las tres canciones</span>
            <ol style={{ margin: 0, paddingLeft: 22, display: 'grid', gap: 6 }}>
              {datos.trioOculto.map((c) => (
                <li key={c.id}>
                  <span><b>{c.titulo}</b> · {c.artista}<br /><span className="grande">{verCancion ? c.anio : '····'}</span></span>
                </li>
              ))}
            </ol>
            {verSolucion && (
              <div className="aviso info" role="status">
                <b>Orden correcto, de la más antigua a la más nueva:</b>
                <ol style={{ margin: '6px 0 0', paddingLeft: 22, display: 'grid', gap: 4 }}>
                  {[...datos.trioOculto].sort((a, b) => a.anio - b.anio).map((c) => (
                    <li key={c.id}><b>{c.anio}</b> · {c.titulo} · {c.artista}</li>
                  ))}
                </ol>
              </div>
            )}
            <MandoSpotify canciones={datos.trioOculto} enPrueba={enPrueba} avisar={avisar} />
            <div className="fila">
              <button className="peque" aria-pressed={verSolucion} onClick={() => setVerSolucion((v) => !v)}>{verSolucion ? 'Ocultar la solución' : 'Ver la solución'}</button>
              <button className="sec peque" onPointerDown={() => setMirando(true)} onPointerUp={() => setMirando(false)} onPointerLeave={() => setMirando(false)} onPointerCancel={() => setMirando(false)} onContextMenu={(e) => e.preventDefault()} aria-pressed={mirando} style={{ touchAction: 'none', userSelect: 'none' }}>Mantén para ver los años (V)</button>
              {(datos.fase === 'GIRANDO' || datos.fase === 'PRUEBA') && (
                <button className="sec peque" onClick={() => void hacer({ tipo: 'cambiarCancion' })}>Cambiar canciones</button>
              )}
            </div>
            <p className="nota">Los años no están en la tele hasta la solución. El orden de arriba abajo es el que ven los jugadores al empezar.</p>
          </div>
        )}

        {datos.fase === 'INICIO' && (
          <>
            <p>Han entrado {datos.jugadores.filter((j) => j.conMovil).length} de {datos.jugadores.length} jugadores. Basta con un móvil por equipo.</p>
            {datos.jugadores.some((j) => j.equipoId === '') && (
              <p className="aviso">Hay {datos.jugadores.filter((j) => j.equipoId === '').length} sin equipo. Haz los equipos en la pestaña Jugadores antes de empezar.</p>
            )}
            <EquiposRapidos datos={datos} avisar={avisar} />
            <div className="fila">
              <button onClick={() => void hacer({ tipo: 'empezar' })}>Empezar la partida</button>
              <button className="sec" onClick={alAbrirAjustes}>Cambiar equipos y ajustes…</button>
            </div>
          </>
        )}
      </section>

      <section className="tarjeta" aria-labelledby="t-acciones">
        <h2 id="t-acciones" className="solo-lectores">Cronómetro y acciones</h2>
        <div className={`reloj${ultimos ? ' urgente' : ''}`} role="timer" aria-live="off" style={{ fontSize: 110 }}>
          {datos.reloj.estado === 'parado' ? '–' : cuenta.segundos}
        </div>
        {(datos.fase === 'PRUEBA' || datos.fase === 'ROBANDO') && (
          <>
            <p className="nota" role="status">
              {datos.pausado || datos.reloj.estado === 'pausado' ? 'Cronómetro en pausa.' : cuenta.agotado ? 'Se acabó el tiempo: los móviles están bloqueados.' : 'Cronómetro en marcha.'}
            </p>
            <div className="fila">
              <button className="sec" onClick={() => void alternarReloj()}>
                {datos.pausado || datos.reloj.estado === 'pausado' ? 'Reanudar (espacio)' : 'Pausar (espacio)'}
              </button>
              <button className="sec" onClick={() => void enviar('/api/control/tiempo/sumar')}>+10 s</button>
            </div>
          </>
        )}

        <div className="acciones">
          {datos.fase === 'TURNO' && <button className="grande-btn" onClick={() => void hacer({ tipo: 'girar' })}>Girar la ruleta (G)</button>}
          {datos.fase === 'GIRANDO' && <button className="grande-btn" onClick={() => void hacer({ tipo: 'empezarPrueba' })}>Poner la canción y empezar</button>}
          {(datos.fase === 'PRUEBA' || datos.fase === 'ROBANDO') && (
            <>
              <button className="ok grande-btn" onClick={() => juzgar(true)}>Acierto (A)</button>
              <button className="mal grande-btn" onClick={() => juzgar(false)}>Fallo (F)</button>
              {datos.fase === 'PRUEBA' && info?.valida === 'app' && <p className="nota">Lo valida la app con la respuesta del móvil. Estos botones son por si el móvil falla.</p>}
            </>
          )}
          {datos.fase === 'ROBO' && (
            <>
              <p style={{ margin: 0, fontWeight: 800 }}>¿Quién roba?</p>
              {datos.equipos.filter((e) => e.id !== datos.equipoEnTurnoId).map((e) => (
                <button key={e.id} style={{ background: colorDeEquipo(e.id).fondo }} onClick={() => void hacer({ tipo: 'robar', equipoId: e.id })}>
                  Roba {e.nombre}
                </button>
              ))}
              <button className="sec" onClick={() => void hacer({ tipo: 'nadieRoba' })}>Nadie roba</button>
            </>
          )}
          {datos.fase === 'ROBANDO' && <p className="nota">Roba {datos.equipos.find((e) => e.id === datos.ladronId)?.nombre}.</p>}
          {datos.fase === 'SOLUCION' && <button className="grande-btn" onClick={() => void hacer({ tipo: 'siguiente' })}>Siguiente (S)</button>}
          {datos.fase === 'FINAL' && <Final datos={datos} hacer={hacer} alAbrirAjustes={alAbrirAjustes} />}
        </div>
      </section>

      <section className="tarjeta" aria-labelledby="t-marcador">
        <h2 id="t-marcador" className="grande" style={{ fontSize: 24 }}>Marcador</h2>
        <Marcador equipos={datos.equipos} enTurno={datos.equipoEnTurnoId} jugadores={datos.jugadores} />
        <details>
          <summary style={{ fontWeight: 800, minHeight: 44, paddingTop: 9 }}>Corregir puntos</summary>
          <div style={{ display: 'grid', gap: 6 }}>
            {datos.equipos.map((e) => (
              <div key={e.id} className="fila" style={{ justifyContent: 'space-between' }}>
                <span>{e.nombre}</span>
                <span className="fila" style={{ gap: 6 }}>
                  <button className="sec peque" aria-label={`Quitar un punto a ${e.nombre}`} onClick={() => void hacer({ tipo: 'ajustarPuntos', equipoId: e.id, delta: -1 })}>−1</button>
                  <button className="sec peque" aria-label={`Dar un punto a ${e.nombre}`} onClick={() => void hacer({ tipo: 'ajustarPuntos', equipoId: e.id, delta: 1 })}>+1</button>
                </span>
              </div>
            ))}
          </div>
        </details>
      </section>
    </div>
  );
}

function Final({ datos, hacer, alAbrirAjustes }: { datos: MensajeControl; hacer: (a: Record<string, unknown>) => Promise<void>; alAbrirAjustes: () => void }) {
  const nombres = datos.equipos.filter((e) => datos.ganadores.includes(e.id)).map((e) => e.nombre).join(' y ');
  return (
    <>
      <p style={{ margin: 0, fontWeight: 800 }}>{datos.ganadores.length > 1 ? `Empate: ${nombres}` : `Gana ${nombres}`}</p>
      {datos.empate === 'pendiente' && (
        <>
          <p className="nota">¿Cómo se resuelve el empate?</p>
          <button onClick={() => void hacer({ tipo: 'resolverEmpate', decision: 'desempate' })}>Prueba de desempate</button>
          <button className="sec" onClick={() => void hacer({ tipo: 'resolverEmpate', decision: 'compartida' })}>Victoria compartida</button>
        </>
      )}
      <button className="sec" onClick={alAbrirAjustes}>Nueva partida…</button>
    </>
  );
}

/** Cambia cuántos equipos hay (2 a 8) y cómo se llaman, solo antes de empezar. Es una partida nueva con los mismos ajustes. */
function EquiposRapidos({ datos, avisar }: { datos: MensajeControl; avisar: (texto: string) => void }) {
  const nombres = datos.equipos.map((e) => e.nombre);
  const [abierto, setAbierto] = useState(false);
  const [borrador, setBorrador] = useState<string[]>(nombres);
  const [guardando, setGuardando] = useState(false);

  const abrir = () => {
    setBorrador(nombres);
    setAbierto(true);
  };
  const poner = (n: number) => setBorrador((previo) => Array.from({ length: n }, (_, i) => previo[i] ?? `Equipo ${i + 1}`));
  const sinCambios = borrador.length === nombres.length && borrador.every((n, i) => n.trim() === nombres[i]);

  const guardar = async () => {
    setGuardando(true);
    const r = await enviar('/api/control/partida/equipos', { equipos: borrador.map((n) => n.trim()) });
    setGuardando(false);
    if (r.ok) {
      setAbierto(false);
      avisar('Equipos cambiados.');
    } else avisar(r.error);
  };

  if (!abierto) {
    return (
      <p className="fila" style={{ margin: 0 }}>
        <b>{nombres.length} equipos</b>
        <button className="sec peque" onClick={abrir}>Cambiar número y nombres</button>
      </p>
    );
  }
  return (
    <fieldset style={{ border: '2px solid var(--ink)', borderRadius: 14, padding: 12, display: 'grid', gap: 10, margin: 0 }}>
      <legend style={{ fontWeight: 800, padding: '0 6px' }}>Equipos</legend>
      <div className="fila">
        <button className="sec peque" aria-label="Quitar un equipo" disabled={borrador.length <= 2} onClick={() => poner(borrador.length - 1)}>−</button>
        <b aria-live="polite" style={{ minWidth: 110, textAlign: 'center' }}>{borrador.length} equipos</b>
        <button className="sec peque" aria-label="Añadir un equipo" disabled={borrador.length >= 8} onClick={() => poner(borrador.length + 1)}>+</button>
      </div>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {borrador.map((nombre, i) => (
          <label key={i}>Equipo {i + 1}
            <input value={nombre} maxLength={30} onChange={(e) => setBorrador((p) => p.map((n, j) => (j === i ? e.target.value : n)))} />
          </label>
        ))}
      </div>
      <p className="nota" style={{ margin: 0 }}>
        Se conservan los jugadores y los ajustes. Quien estuviera en un equipo que desaparece queda sin equipo, y los móviles que ya habían entrado tendrán que volver a elegir su nombre.
      </p>
      <div className="fila">
        <button className="peque" disabled={guardando || sinCambios || borrador.some((n) => n.trim() === '')} onClick={() => void guardar()}>Guardar equipos</button>
        <button className="sec peque" onClick={() => setAbierto(false)}>Cancelar</button>
      </div>
    </fieldset>
  );
}

function titulo(d: MensajeControl): string {
  switch (d.fase) {
    case 'INICIO': return 'Preparando la partida';
    case 'TURNO': return 'Turno: gira la ruleta';
    case 'GIRANDO': return 'La ruleta ha girado';
    case 'PRUEBA': return 'Prueba en marcha';
    case 'ROBO': return 'Oportunidad de robo';
    case 'ROBANDO': return 'Intento de robo';
    case 'SOLUCION': return 'Solución';
    case 'FINAL': return 'Final de la partida';
  }
}

const CSS = `
  .partida { display: grid; gap: 14px; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr) minmax(0, 0.9fr); align-items: start; }
  @media (max-width: 1000px) { .partida { grid-template-columns: 1fr; } }
  .partida .turno { display: grid; gap: 10px; align-content: start; }
  .etiqueta { display: inline-block; width: fit-content; background: var(--ink); color: #fff; border-radius: 99px; padding: 2px 14px; font-weight: 800; margin: 0; }
  .cancion { background: #fff; border-radius: 14px; padding: 12px; display: grid; gap: 6px; border: 3px dashed var(--ink); }
  .partida .reloj { text-align: center; }
  .partida .reloj.urgente { color: #fff; background: var(--red); border-radius: 14px; }
  .acciones { display: grid; gap: 10px; margin-top: 10px; }
  .grande-btn { min-height: 64px; font-size: 22px; }
`;
