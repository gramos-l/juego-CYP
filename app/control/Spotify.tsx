/**
 * Spotify en el Control: el mando de la tarjeta de canción y la cuenta en Ajustes.
 * Todo pasa por el servidor; el navegador solo manda el id de la canción de la lista.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { enviar, obtener } from './api';

interface Pista {
  cancionId: number;
  estado: 'ok' | 'manual' | 'no-encontrada';
  uri: string | null;
  titulo: string | null;
  artista: string | null;
}

interface Estado {
  conectado: boolean;
  sonando?: boolean;
  titulo?: string | null;
  artista?: string | null;
  volumen?: number | null;
  dispositivo?: string | null;
  esperadas?: Array<{ cancionId: number; pista: Pista | null }>;
  /** Id de la canción en juego que está sonando, o null si suena otra cosa. */
  deLaPrueba?: number | null;
  error?: string;
}

/** Las canciones de la partida se llaman `c123`; en la lista, 123. */
export const idNumerico = (cancionId: string): number => Number(cancionId.replace(/^c/, ''));

const CAJA: CSSProperties = {
  display: 'grid', gap: 8, padding: 12, borderRadius: 12, background: '#e8f3ea', border: '2px solid #9cc5a5',
};

/** Consulta el estado cada 2 segundos mientras el mando está a la vista. */
function useEstadoSpotify(): [Estado | null, () => void] {
  const [estado, setEstado] = useState<Estado | null>(null);
  const refrescar = useCallback(async () => {
    const r = await obtener<Estado>('/api/control/spotify/estado');
    if (r.ok) return setEstado(r);
    // Con Spotify caído el servidor aún manda las pistas esperadas: el DJ sigue viendo qué tocaría.
    const esperadas = (r as { esperadas?: Estado['esperadas'] }).esperadas;
    setEstado({ conectado: true, error: r.error, ...(esperadas ? { esperadas } : {}) });
  }, []);
  useEffect(() => {
    void refrescar();
    const t = setInterval(() => void refrescar(), 2000);
    return () => clearInterval(t);
  }, [refrescar]);
  return [estado, () => void refrescar()];
}

/** Lo que Spotify pondrá para una canción, dicho de forma corta. */
function textoPista(p: Pista | null | undefined): { texto: string; aviso: boolean } {
  if (!p) return { texto: 'Buscando la canción en Spotify…', aviso: false };
  if (p.estado === 'no-encontrada' || !p.uri) return { texto: 'No está en Spotify con este título y artista. Elige la pista en Ajustes › Spotify.', aviso: true };
  return { texto: `En Spotify: «${p.titulo}» · ${p.artista}${p.estado === 'manual' ? ' (elegida a mano)' : ''}`, aviso: false };
}

/**
 * Mando de la prueba: una línea por canción en juego (una, o las tres de Cronología) con lo que Spotify pondrá
 * y su botón ▶, y debajo pausa, volumen y lo que suena de verdad, marcado si no es de la prueba.
 */
export function MandoSpotify({ canciones, enPrueba, avisar }: { canciones: Array<{ id: string; titulo: string }>; enPrueba: boolean; avisar: (t: string) => void }) {
  const [estado, refrescar] = useEstadoSpotify();
  const [volumen, setVolumen] = useState<number | null>(null);
  const moviendo = useRef(false);
  useEffect(() => {
    if (!moviendo.current && typeof estado?.volumen === 'number') setVolumen(estado.volumen);
  }, [estado?.volumen]);

  if (!estado) return <div style={CAJA}>Mirando Spotify…</div>;
  if (!estado.conectado) return <div style={CAJA}><span>Spotify no está conectado. Conéctalo en <b>Ajustes › Spotify</b>.</span></div>;

  const mandar = async (cuerpo: Record<string, unknown>) => {
    const r = await enviar('/api/control/spotify', cuerpo);
    if (!r.ok) avisar(r.error);
    setTimeout(refrescar, 300);
  };
  const delJuego = estado.deLaPrueba !== null && estado.deLaPrueba !== undefined;

  let suena: { texto: string; color: string };
  if (estado.error) suena = { texto: estado.error, color: '#9b1c1c' };
  else if (!estado.titulo) suena = { texto: 'No suena nada.', color: 'inherit' };
  else {
    const que = `${estado.sonando ? 'Suena' : 'En pausa'}: «${estado.titulo}» · ${estado.artista}`;
    if (delJuego) suena = { texto: `✓ ${que} — es la de la prueba`, color: '#1d6b35' };
    else if (enPrueba) suena = { texto: `⚠ ${que} — NO es la de la prueba`, color: '#9b1c1c' };
    else suena = { texto: que, color: 'inherit' };
  }

  return (
    <div style={CAJA} role="group" aria-label="Mando de Spotify">
      {canciones.map((c) => {
        const id = idNumerico(c.id);
        const pista = estado.esperadas?.find((e) => e.cancionId === id)?.pista;
        const lo = textoPista(pista);
        const esta = estado.deLaPrueba === id;
        return (
          <div key={c.id} className="fila" style={{ flexWrap: 'nowrap', alignItems: 'center' }}>
            <button className={esta ? 'sec peque' : 'peque'} disabled={!pista?.uri} onClick={() => void mandar({ orden: 'poner', id })}
              aria-label={`Poner ${c.titulo} en Spotify`}>{esta ? '♪ Sonando' : canciones.length > 1 ? '▶' : '▶ Poner esta canción'}</button>
            <span style={{ fontWeight: 600, color: lo.aviso ? '#9b1c1c' : 'inherit' }}>{lo.texto}</span>
          </div>
        );
      })}
      <div className="fila">
        {estado.sonando
          ? <button className="sec peque" onClick={() => void mandar({ orden: 'pausar' })}>⏸ Pausa</button>
          : <button className="sec peque" disabled={!estado.titulo} onClick={() => void mandar({ orden: 'reanudar' })}>▶ Seguir</button>}
        <label className="fila">Volumen
          <input
            type="range" min={0} max={100} step={5} value={volumen ?? 50} disabled={volumen === null}
            onPointerDown={() => { moviendo.current = true; }}
            onChange={(e) => setVolumen(Number(e.target.value))}
            onPointerUp={(e) => { moviendo.current = false; if (volumen !== null) void mandar({ orden: 'volumen', volumen }); e.currentTarget.blur(); }}
            onKeyUp={(e) => { if (e.key.startsWith('Arrow') && volumen !== null) void mandar({ orden: 'volumen', volumen }); }}
            style={{ width: 110 }}
          />
        </label>
      </div>
      <span role="status" style={{ color: suena.color, fontWeight: suena.color === 'inherit' ? 400 : 600 }}>{suena.texto}</span>
    </div>
  );
}

// ---------- Ajustes ----------

interface Cuenta {
  clientId: string | null;
  conectado: boolean;
  faltanPermisos: boolean;
  ultimoError: string | null;
  redireccion: string;
  comprobando: { hechas: number; total: number } | null;
}
interface FilaPista { id: number; titulo: string; artista: string; pista: Pista | null }

export function AjustesSpotify({ avisar }: { avisar: (t: string) => void }) {
  const [cuenta, setCuenta] = useState<Cuenta | null>(null);
  const [filas, setFilas] = useState<FilaPista[]>([]);
  const [clientId, setClientId] = useState('');
  const [verTodas, setVerTodas] = useState(false);

  const cargar = useCallback(async () => {
    const [c, p] = await Promise.all([obtener<Cuenta>('/api/control/spotify/cuenta'), obtener<{ canciones: FilaPista[] }>('/api/control/spotify/pistas')]);
    if (c.ok) setCuenta(c);
    if (p.ok) setFilas(p.canciones);
  }, []);
  useEffect(() => { void cargar(); }, [cargar]);
  useEffect(() => {
    if (!cuenta?.comprobando) return;
    const t = setInterval(() => void cargar(), 1500);
    return () => clearInterval(t);
  }, [cuenta?.comprobando, cargar]);
  useEffect(() => { if (cuenta?.clientId) setClientId(cuenta.clientId); }, [cuenta?.clientId]);

  if (!cuenta) return null;
  const guardarId = async () => {
    const r = await enviar('/api/control/spotify/cuenta', { clientId });
    avisar(r.ok ? 'Client ID guardado. Ahora pulsa «Conectar con Spotify».' : r.error);
    void cargar();
  };
  const sinEncontrar = filas.filter((f) => f.pista?.estado === 'no-encontrada');
  const sinComprobar = filas.filter((f) => !f.pista).length;
  const lista = verTodas ? filas : sinEncontrar;

  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
      <h2 className="grande" style={{ fontSize: 24 }}>Spotify</h2>
      {cuenta.conectado ? (
        <>
          <p className="fila">✓ Conectado con tu cuenta.
            <button className="sec peque" onClick={() => { window.location.href = '/spotify/conectar'; }}>Volver a conectar</button>
            <button className="sec peque" onClick={async () => { await enviar('/api/control/spotify/desconectar'); void cargar(); }}>Desconectar</button>
          </p>
          {cuenta.faltanPermisos && (
            <p className="aviso" role="alert">El juego necesita un permiso nuevo de Spotify. Pulsa «Volver a conectar» y acepta en la página de Spotify.</p>
          )}
          {cuenta.ultimoError && !cuenta.comprobando && (
            <p className="aviso" role="alert">La comprobación se paró: {cuenta.ultimoError}</p>
          )}
        </>
      ) : (
        <>
          <ol className="nota" style={{ margin: 0, paddingLeft: 20 }}>
            <li>En developer.spotify.com › Dashboard, crea una app (marca «Web API»).</li>
            <li>En su «Redirect URI» pon exactamente: <code style={{ userSelect: 'all' }}>{cuenta.redireccion}</code></li>
            <li>Copia su «Client ID» aquí y guárdalo.</li>
            <li>Pulsa «Conectar con Spotify» e inicia sesión con tu cuenta Premium.</li>
          </ol>
          <div className="fila">
            <label style={{ flex: '1 1 260px' }}>Client ID<input value={clientId} onChange={(e) => setClientId(e.target.value.trim())} spellCheck={false} autoComplete="off" /></label>
            <button className="sec" onClick={() => void guardarId()}>Guardar</button>
            <button disabled={!cuenta.clientId} onClick={() => { window.location.href = '/spotify/conectar'; }}>Conectar con Spotify</button>
          </div>
        </>
      )}

      {cuenta.conectado && (
        <>
          <p>
            {cuenta.comprobando
              ? `Comprobando canciones en Spotify: ${cuenta.comprobando.hechas} de ${cuenta.comprobando.total}…`
              : `${filas.length - sinEncontrar.length - sinComprobar} de ${filas.length} canciones tienen su pista en Spotify.` +
                (sinComprobar ? ` Faltan ${sinComprobar} por comprobar.` : '') +
                (sinEncontrar.length ? ` ${sinEncontrar.length} no se han encontrado: elige su pista abajo.` : '')}
          </p>
          <div className="fila">
            <button className="sec peque" disabled={Boolean(cuenta.comprobando)} onClick={async () => { const r = await enviar('/api/control/spotify/comprobar'); if (!r.ok) avisar(r.error); void cargar(); }}>Comprobar las que faltan</button>
            <button className="sec peque" disabled={Boolean(cuenta.comprobando)} onClick={async () => { const r = await enviar('/api/control/spotify/comprobar', { forzar: true }); if (!r.ok) avisar(r.error); void cargar(); }}>Volver a comprobar todas</button>
            <label className="fila"><input type="checkbox" checked={verTodas} onChange={(e) => setVerTodas(e.target.checked)} /> Ver todas</label>
          </div>
          {lista.length > 0 && (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6, maxHeight: 420, overflow: 'auto' }}>
              {lista.map((f) => <FilaCancion key={f.id} fila={f} avisar={avisar} alCambiar={() => void cargar()} />)}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function FilaCancion({ fila, avisar, alCambiar }: { fila: FilaPista; avisar: (t: string) => void; alCambiar: () => void }) {
  const [enlace, setEnlace] = useState('');
  const p = fila.pista;
  const malo = !p || p.estado === 'no-encontrada';
  return (
    <li className="fila-ranking" style={{ display: 'grid', gap: 4, padding: 8 }}>
      <span><b>{fila.titulo}</b> · {fila.artista}</span>
      <span className="nota" style={{ color: p?.estado === 'no-encontrada' ? '#9b1c1c' : 'inherit' }}>
        {!p ? 'Sin comprobar' : p.estado === 'no-encontrada' ? 'No encontrada en Spotify' : `En Spotify: «${p.titulo}» · ${p.artista}${p.estado === 'manual' ? ' (a mano)' : ''}`}
      </span>
      <form className="fila" onSubmit={async (e) => {
        e.preventDefault();
        const r = await enviar('/api/control/spotify/enlace', { id: fila.id, enlace });
        avisar(r.ok ? `Pista guardada para «${fila.titulo}».` : r.error);
        if (r.ok) { setEnlace(''); alCambiar(); }
      }}>
        <input placeholder={malo ? 'Pega el enlace de la canción en Spotify' : 'Cambiar por otro enlace de Spotify'} value={enlace} onChange={(e) => setEnlace(e.target.value)} style={{ flex: '1 1 240px' }} />
        <button className="sec peque" disabled={!enlace.trim()}>Usar esta</button>
      </form>
    </li>
  );
}
