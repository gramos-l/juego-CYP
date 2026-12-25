import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Respuesta } from '../../juego';
import type { MensajeJugador } from '../../servidor/juego';
import '../compartido/estilos.css';
import { Belen, Guirnalda } from '../compartido/adornos';
import { ListaCanciones, Marcador, OrdenarCanciones } from '../compartido/componentes';
import { colorDeEquipo } from '../compartido/equipos';
import { FotoPerfil } from './FotoPerfil';
import { idAleatorio, urlWs, useConexion } from '../compartido/conexion';
import { DECADAS, INFO_PRUEBA, nombreDecada } from '../compartido/pruebas';
import { useCuenta } from '../compartido/tiempo';
import { Ruleta, useGiro } from '../compartido/ruleta';

/*
 * Página del móvil. Va por HTTP normal: nada de HTTPS, PWA, cámara en directo ni portapapeles moderno.
 * Solo guarda el identificador para volver a entrar.
 */

const CLAVE = 'ruleta.movil';

interface Guardado {
  id: string;
  codigo: string;
  unido: boolean;
}

function leerGuardado(): Guardado {
  let g: Partial<Guardado> = {};
  try {
    g = JSON.parse(localStorage.getItem(CLAVE) ?? '{}') as Partial<Guardado>;
  } catch {
    /* datos corruptos: se empieza de cero */
  }
  const codigoUrl = new URLSearchParams(location.search).get('c')?.trim().toUpperCase();
  const id = typeof g.id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(g.id) ? g.id : idAleatorio();
  const mismoCodigo = !codigoUrl || codigoUrl === g.codigo;
  return { id, codigo: codigoUrl ?? g.codigo ?? '', unido: mismoCodigo && g.unido === true };
}

const guardar = (g: Guardado) => localStorage.setItem(CLAVE, JSON.stringify(g));

// ---------- Entrada ----------

interface InfoSala {
  entradaAbierta: boolean;
  /** La lista del DJ. `ocupada`: ya la ha elegido otro móvil. */
  personas: { id: string; nombre: string; ocupada: boolean }[];
}

function Entrada({ inicial, alUnirse }: { inicial: Guardado; alUnirse: (g: Guardado) => void }) {
  const [codigo, setCodigo] = useState(inicial.codigo);
  const [persona, setPersona] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  const [sala, setSala] = useState<InfoSala | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (codigo.trim().length < 4) {
      setSala(null);
      return;
    }
    let activo = true;
    const espera = setTimeout(async () => {
      try {
        const r = await fetch(`/api/sala?codigo=${encodeURIComponent(codigo.trim())}`);
        const datos = (await r.json()) as InfoSala & { ok: boolean; error?: string };
        if (!activo) return;
        if (datos.ok) {
          setSala(datos);
          setError(null);
        } else {
          setSala(null);
          setError(r.status === 429 ? 'Demasiados intentos. Espera un momento.' : 'Ese código no es correcto.');
        }
      } catch {
        if (activo) setError('No se puede conectar. ¿Estás en la misma wifi que el Mac?');
      }
    }, 300);
    return () => {
      activo = false;
      clearTimeout(espera);
    };
  }, [codigo, vuelta]);

  // Mientras se elige, la lista se refresca para ver quién ha entrado ya.
  useEffect(() => {
    const id = setInterval(() => setVuelta((v) => v + 1), 4000);
    return () => clearInterval(id);
  }, []);

  const unirse = async () => {
    if (!persona) return;
    setEnviando(true);
    setError(null);
    try {
      const r = await fetch('/api/unirse', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codigo: codigo.trim(), jugadorId: inicial.id, persona }),
      });
      const datos = (await r.json()) as { ok: boolean; error?: string };
      if (!datos.ok) {
        setError(datos.error ?? 'No se pudo entrar.');
        setPersona(null);
        setVuelta((v) => v + 1);
        return;
      }
      alUnirse({ id: inicial.id, codigo: codigo.trim().toUpperCase(), unido: true });
    } catch {
      setError('No se puede conectar. ¿Estás en la misma wifi que el Mac?');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <>
      <Belen />
      <main style={{ maxWidth: 480, margin: '0 auto', padding: 16, display: 'grid', gap: 16 }}>
        <h1 style={{ fontSize: 34, textAlign: 'center' }}>La ruleta musical de los Rapallo</h1>
        <form
          className="tarjeta"
          style={{ display: 'grid', gap: 14 }}
          onSubmit={(e) => {
            e.preventDefault();
            void unirse();
          }}
        >
          {/* Con el QR el código ya viene puesto: solo se pide si falta o no vale. */}
          {!sala && (
            <label>
              Código de la sala
              <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} maxLength={8} autoCapitalize="characters" autoComplete="off" inputMode="text" aria-describedby="ayuda-codigo" />
              <span id="ayuda-codigo" className="nota" style={{ fontWeight: 400 }}>Sale en la tele, debajo del QR.</span>
            </label>
          )}

          {sala && !sala.entradaAbierta && <p className="aviso" role="alert">La entrada está cerrada. Pídele al DJ que la abra.</p>}
          {sala && (
            <fieldset className="quien">
              <legend className="grande" style={{ fontSize: 30 }}>¿Quién eres?</legend>
              {[...sala.personas]
                .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
                .map((p) => (
                  <button key={p.id} type="button" aria-pressed={persona === p.id} disabled={p.ocupada} onClick={() => setPersona(p.id)}>
                    <span>{p.nombre}</span>
                    {p.ocupada && <span className="nota">Ya ha entrado</span>}
                  </button>
                ))}
              {sala.personas.length === 0 && <p>El DJ todavía no ha puesto la lista de jugadores.</p>}
              <p className="nota">¿No sales en la lista? Pídele al DJ que te añada.</p>
            </fieldset>
          )}

          {error && <p className="aviso" role="alert">{error}</p>}
          {sala && (
            <button type="submit" disabled={!sala.entradaAbierta || !persona || enviando} style={persona ? { position: 'sticky', bottom: 12 } : undefined}>
              {enviando ? 'Entrando…' : persona ? `Entrar como ${sala.personas.find((p) => p.id === persona)?.nombre ?? ''}` : 'Elige tu nombre'}
            </button>
          )}
        </form>
      </main>
    </>
  );
}

// ---------- Partida ----------

function Partida({ guardado, alSalir }: { guardado: Guardado; alSalir: (motivo: 'nueva' | 'fuera') => void }) {
  const pendientes = useRef(new Map<string, (error: string | null) => void>());
  const [aviso, setAviso] = useState<string | null>(null);
  const temporizador = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const mostrarAviso = useCallback((texto: string) => {
    setAviso(texto);
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => setAviso(null), 3500);
  }, []);

  const { datos, recibidoEn, conectado, cierre, enviar } = useConexion<MensajeJugador>(
    urlWs('/ws/jugador', { id: guardado.id, codigo: guardado.codigo }),
    (m) => {
      if (m.tipo === 'resultado' && typeof m.id === 'string') {
        const fin = pendientes.current.get(m.id);
        pendientes.current.delete(m.id);
        fin?.(m.ok === true ? null : String(m.error ?? 'No se pudo.'));
      } else if (m.tipo === 'boda') {
        mostrarAviso(m.ok === true ? '¡Canción apuntada para la boda!' : String(m.error ?? 'No se pudo apuntar.'));
      } else if (m.tipo === 'error') {
        mostrarAviso(String(m.error ?? 'Error'));
      }
    },
  );

  useEffect(() => {
    if (cierre === 4410) alSalir('nueva');
    if (cierre === 4403) alSalir('fuera');
  }, [cierre, alSalir]);

  /** Manda una intención. Cuenta la primera pulsación: el servidor decide y avisa si llegó tarde. */
  const intentar = useCallback(
    (intento: Record<string, unknown>) => {
      const id = idAleatorio(8);
      if (!enviar({ tipo: 'intento', id, intento })) {
        mostrarAviso('Sin conexión. Reintentando…');
        return;
      }
      navigator.vibrate?.(30);
      pendientes.current.set(id, (error) => error && mostrarAviso(error));
    },
    [enviar, mostrarAviso],
  );

  /** Suelta el nombre: el servidor cierra la conexión y se vuelve a la lista. */
  const soltar = async () => {
    try {
      const r = await fetch('/api/soltar', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codigo: guardado.codigo, jugadorId: guardado.id }),
      });
      const j = (await r.json()) as { ok: boolean; error?: string };
      if (!j.ok) mostrarAviso(j.error ?? 'No se pudo.');
    } catch {
      mostrarAviso('Sin conexión. Prueba otra vez.');
    }
  };

  const cuenta = useCuenta(datos?.reloj, recibidoEn);
  const giro = useGiro(datos?.fase);
  if (!datos) return <main style={{ padding: 16 }}><p role="status">Conectando…</p></main>;

  const miEquipo = datos.equipos.find((e) => e.id === datos.miEquipoId);
  const colorMio = colorDeEquipo(datos.miEquipoId);
  const enTurno = datos.equipos.find((e) => e.id === datos.equipoEnTurnoId);
  const info = datos.prueba ? INFO_PRUEBA[datos.prueba] : null;
  const ultimos = cuenta.corriendo && cuenta.segundos <= 5 && cuenta.segundos > 0;

  return (
    <div style={{ minHeight: '100dvh' }}>
      <header style={{ background: colorMio.fondo, color: colorMio.tinta, padding: '10px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div>
          <b>{datos.miNombre}</b>
          <div className="nota">{miEquipo?.nombre ?? 'Sin equipo todavía'}</div>
        </div>
        <div className="nota" aria-live="polite">{datos.fase === 'INICIO' ? 'Esperando' : `Ronda ${datos.ronda}/${datos.totalRondas}`}</div>
      </header>

      <Guirnalda />
      {datos.miEquipoId === '' && datos.fase !== 'INICIO' && <p className="aviso" role="status" style={{ margin: 12 }}>Todavía no tienes equipo. Pídeselo al DJ.</p>}
      {!conectado && <p className="aviso" role="status" style={{ margin: 12 }}>Sin conexión. Reconectando…</p>}
      {aviso && <p className="aviso info" role="alert" style={{ margin: 12 }}>{aviso}</p>}

      <main style={{ padding: 16, display: 'grid', gap: 16, maxWidth: 560, margin: '0 auto' }}>
        {datos.fase === 'INICIO' && (
          <section className="tarjeta centro" style={{ display: 'grid', gap: 8 }}>
            <h2 style={{ fontSize: 34 }}>¡Ya estás dentro!</h2>
            <p>{miEquipo ? `Juegas con ${miEquipo.nombre}. En cuanto el DJ empiece la partida, aquí te tocará jugar.` : 'El DJ te pondrá en un equipo antes de empezar.'}</p>
            <FotoPerfil id={guardado.id} codigo={guardado.codigo} fotoUrl={datos.miFotoUrl} />
            <button className="sec peque" onClick={() => void soltar()}>No soy {datos.miNombre}</button>
          </section>
        )}

        {datos.fase === 'TURNO' && (
          <section className="tarjeta centro" style={{ display: 'grid', gap: 12 }}>
            {datos.esMiTurno ? (
              <>
                <h2 style={{ fontSize: 36 }}>¡Es vuestro turno!</h2>
                <button style={{ minHeight: 92, fontSize: 28, background: colorMio.fondo }} onClick={() => intentar({ tipo: 'girar' })}>
                  Girar la ruleta
                </button>
                <p className="nota">Cualquiera del equipo puede pulsar. Cuenta la primera pulsación.</p>
              </>
            ) : (
              <>
                <h2 style={{ fontSize: 30 }}>Turno de {enTurno?.nombre}</h2>
                <p>Atentos: si fallan, podréis robar.</p>
              </>
            )}
          </section>
        )}

        {datos.fase === 'GIRANDO' && info && (
          <section className="centro" style={{ display: 'grid', gap: 12, justifyItems: 'center' }}>
            <Ruleta pruebas={datos.pruebasActivas} objetivo={datos.prueba} animar={giro.animar} />
            {giro.revelada ? (
              <div className="tarjeta" style={{ display: 'grid', gap: 8, width: '100%', boxSizing: 'border-box', background: info.color, color: info.tinta }}>
                <h2 style={{ fontSize: 36 }}>{info.nombre}</h2>
                <p>El DJ está poniendo la canción…</p>
              </div>
            ) : (
              <p className="grande" role="status" style={{ fontSize: 28 }}>Girando…</p>
            )}
          </section>
        )}

        {(datos.fase === 'PRUEBA' || datos.fase === 'ROBANDO') && info && datos.prueba && (
          <Pregunta
            datos={datos}
            cuenta={cuenta}
            ultimos={ultimos}
            puedeResponder={datos.fase === 'PRUEBA' ? datos.esMiTurno : datos.ladronId === datos.miEquipoId}
            alResponder={(respuesta) =>
              intentar({ tipo: datos.fase === 'PRUEBA' ? 'responder' : 'responderRobo', respuesta })
            }
          />
        )}

        {datos.fase === 'ROBO' && (
          <section className="tarjeta centro" style={{ display: 'grid', gap: 12 }}>
            <h2 style={{ fontSize: 34 }}>{enTurno?.nombre} ha fallado</h2>
            {datos.puedeRobar ? (
              <>
                <button className="mal" style={{ minHeight: 100, fontSize: 30 }} onClick={() => intentar({ tipo: 'robar' })}>
                  ¡Robar por {datos.config.puntosRobo} {datos.config.puntosRobo === 1 ? 'punto' : 'puntos'}!
                </button>
                <p className="nota">Se lo lleva la primera pulsación. Solo hay un intento.</p>
              </>
            ) : (
              <p>{datos.esMiTurno ? 'Esperad: otro equipo puede robar.' : 'El DJ decide quién roba.'}</p>
            )}
          </section>
        )}

        {datos.fase === 'SOLUCION' && <Solucion datos={datos} />}

        {datos.fase === 'FINAL' && (
          <section className="tarjeta centro" style={{ display: 'grid', gap: 10 }}>
            <h2 style={{ fontSize: 38 }}>¡Se acabó!</h2>
            <p>
              {datos.ganadores.length > 1 ? 'Ganan a la vez: ' : 'Gana: '}
              <b>{datos.equipos.filter((e) => datos.ganadores.includes(e.id)).map((e) => e.nombre).join(' y ')}</b>
            </p>
            {datos.ganadores.includes(datos.miEquipoId) && <p>¡Es vuestro equipo! Cada uno puede elegir una canción para la boda.</p>}
            {datos.puedeProponerBoda && <ElegirCancion actual={datos.miCancionBoda} alEnviar={(titulo, artista) => enviar({ tipo: 'boda', titulo, artista })} />}
          </section>
        )}

        {datos.pausado && <p className="aviso info" role="status">Partida en pausa.</p>}

        <details open={datos.fase === 'INICIO' || datos.fase === 'TURNO'}>
          <summary style={{ fontWeight: 800, minHeight: 44, paddingTop: 9 }}>Marcador</summary>
          <Marcador equipos={datos.equipos} enTurno={datos.equipoEnTurnoId} jugadores={datos.jugadores} />
        </details>
      </main>
    </div>
  );
}

function ElegirCancion({ actual, alEnviar }: { actual: { titulo: string; artista: string } | null; alEnviar: (titulo: string, artista: string) => boolean }) {
  const [titulo, setTitulo] = useState(actual?.titulo ?? '');
  const [artista, setArtista] = useState(actual?.artista ?? '');
  return (
    <form
      style={{ display: 'grid', gap: 8, textAlign: 'left' }}
      onSubmit={(e) => {
        e.preventDefault();
        alEnviar(titulo, artista);
      }}
    >
      <label>Título<input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={150} required /></label>
      <label>Artista<input value={artista} onChange={(e) => setArtista(e.target.value)} maxLength={150} required /></label>
      <button type="submit">{actual ? 'Cambiar mi canción' : 'Apuntar mi canción'}</button>
      {actual && <p className="nota">Ahora mismo: «{actual.titulo}» de {actual.artista}.</p>}
    </form>
  );
}

function Pregunta(props: {
  datos: MensajeJugador;
  cuenta: ReturnType<typeof useCuenta>;
  ultimos: boolean;
  puedeResponder: boolean;
  alResponder: (r: Respuesta) => void;
}) {
  const { datos, cuenta, ultimos, puedeResponder, alResponder } = props;
  const info = INFO_PRUEBA[datos.prueba!];
  const [orden, setOrden] = useState<string[]>(() => (datos.trio ?? []).map((c) => c.id));
  const [decada, setDecada] = useState<number | null>(null);
  const [enviado, setEnviado] = useState(false);

  // Nueva pregunta: se limpia lo elegido.
  useEffect(() => {
    setOrden((datos.trio ?? []).map((c) => c.id));
    setDecada(null);
    setEnviado(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos.fase, datos.equipoEnTurnoId, datos.prueba, datos.trio?.map((c) => c.id).join(',')]);

  const bloqueado = datos.pausado || cuenta.agotado || !cuenta.corriendo || enviado;
  const equipoQueJuega = datos.equipos.find((e) => e.id === datos.equipoEnTurnoId);
  const mover = (desde: number, hasta: number) =>
    setOrden((previo) => {
      const nuevo = [...previo];
      const [id] = nuevo.splice(desde, 1);
      nuevo.splice(hasta, 0, id as string);
      return nuevo;
    });
  const total = datos.ajustePrueba?.segundos ?? 1;

  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12, background: info.color, color: info.tinta }}>
      <div className="fila" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 32 }}>{info.nombre}</h2>
        <span className="reloj" role="timer" aria-live="off" style={{ fontSize: 56, color: ultimos ? '#fff' : undefined, background: ultimos ? '#b3202a' : undefined, borderRadius: 14, padding: '0 10px' }}>
          {cuenta.segundos}
        </span>
      </div>
      <div className="barra" aria-hidden="true"><i style={{ width: `${Math.min(100, (cuenta.ms / (total * 1000)) * 100)}%` }} /></div>
      <p style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>{info.descripcion}</p>
      <p style={{ fontSize: 18, fontWeight: 600 }}>{info.pregunta}</p>

      {!puedeResponder && <p>{datos.fase === 'ROBANDO' ? `Roba ${datos.equipos.find((e) => e.id === datos.ladronId)?.nombre ?? 'otro equipo'}.` : `Responde ${equipoQueJuega?.nombre}.`}</p>}

      {datos.trio && !puedeResponder && <ListaCanciones canciones={datos.trio} />}
      {puedeResponder && datos.prueba === 'cronologia' && datos.trio && (
        <>
          <OrdenarCanciones canciones={datos.trio} orden={orden} alMover={mover} bloqueado={bloqueado} />
          <button className="ok confirmar-fijo" disabled={bloqueado} onClick={() => { setEnviado(true); alResponder({ tipo: 'orden', ids: orden }); }}>
            Confirmar este orden
          </button>
        </>
      )}

      {puedeResponder && datos.prueba === 'decada' && (
        <>
          <div className="decadas" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
            {DECADAS.map((d) => (
              <button key={d} className="sec" aria-pressed={decada === d} disabled={bloqueado} onClick={() => setDecada(d)}>
                {decada === d ? '✓ ' : ''}{nombreDecada(d)}
              </button>
            ))}
          </div>
          <button className="ok confirmar-fijo" disabled={decada === null || bloqueado} onClick={() => { setEnviado(true); alResponder({ tipo: 'decada', decada: decada as number }); }}>
            Confirmar respuesta
          </button>
        </>
      )}

      {puedeResponder && info.valida === 'dj' && (
        <p style={{ fontSize: 22, fontWeight: 800 }}>Responded en voz alta. El DJ decide si es correcto.</p>
      )}
      {enviado && <p role="status">Respuesta enviada ✔</p>}
      {cuenta.agotado && <p role="status" style={{ fontWeight: 800 }}>Se acabó el tiempo.</p>}
    </section>
  );
}

function Solucion({ datos }: { datos: MensajeJugador }) {
  const turno = datos.equipos.find((e) => e.id === datos.equipoEnTurnoId)?.nombre ?? '';
  const ladron = datos.equipos.find((e) => e.id === datos.ladronId)?.nombre ?? '';
  const textos: Record<string, string> = {
    acierto: `¡${turno} acierta!`,
    fallo: `${turno} falla.`,
    robo: `¡${ladron} se lo lleva!`,
    'robo-fallido': `${ladron} falla el robo.`,
    'nadie-roba': `${turno} falla y nadie roba.`,
  };
  return (
    <section className="tarjeta centro" style={{ display: 'grid', gap: 8 }}>
      <h2 style={{ fontSize: 34 }}>{datos.resultado ? textos[datos.resultado] : ''}</h2>
      {datos.solucion && (
        <p style={{ fontSize: 20 }}>
          <b>{datos.solucion.titulo}</b><br />{datos.solucion.artista} · {datos.solucion.anio}
        </p>
      )}
      {datos.solucionOrden && <ListaCanciones canciones={datos.solucionOrden} />}
    </section>
  );
}

// ---------- Raíz ----------

function App() {
  const [guardado, setGuardado] = useState<Guardado>(leerGuardado);
  const [mensaje, setMensaje] = useState<string | null>(null);

  const alUnirse = (g: Guardado) => {
    guardar(g);
    setGuardado(g);
    setMensaje(null);
    history.replaceState(null, '', location.pathname);
  };

  const alSalir = useCallback((motivo: 'nueva' | 'fuera') => {
    setGuardado((g) => {
      const siguiente = { ...g, unido: false, codigo: motivo === 'nueva' ? '' : g.codigo };
      guardar(siguiente);
      return siguiente;
    });
    setMensaje(motivo === 'nueva' ? 'La partida ha terminado. Escanea el QR nuevo de la tele para entrar en la siguiente.' : 'Elige quién eres para volver a entrar.');
  }, []);

  return guardado.unido ? (
    <Partida guardado={guardado} alSalir={alSalir} />
  ) : (
    <>
      {mensaje && <p className="aviso info" role="status" style={{ margin: 12 }}>{mensaje}</p>}
      <Entrada inicial={guardado} alUnirse={alUnirse} />
    </>
  );
}

document.body.classList.add('movil'); // elige el fondo vertical
createRoot(document.getElementById('raiz')!).render(<StrictMode><App /></StrictMode>);
