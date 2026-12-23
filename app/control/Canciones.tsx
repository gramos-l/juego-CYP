import { useCallback, useEffect, useState } from 'react';
import { enviar, obtener } from './api';

interface Cancion {
  id: number;
  titulo: string;
  artista: string;
  anio: number;
  enlace: string | null;
  activa: boolean;
}

interface Vista {
  nuevas: Array<{ linea: number; titulo: string; artista: string; anio: number }>;
  duplicadas: Array<{ fila: { linea: number; titulo: string; artista: string }; motivo: string }>;
  errores: Array<{ linea: number; texto: string; error: string }>;
}

function MusicaPropia({ avisar, alCambiar }: { avisar: (t: string) => void; alCambiar: () => void }) {
  const [info, setInfo] = useState<{ carpeta: string; archivos: number; conAudio: number } | null>(null);
  const [sin, setSin] = useState<string[]>([]);
  useEffect(() => {
    void obtener<{ carpeta: string; archivos: number; conAudio: number }>('/api/control/musica').then((r) => r.ok && setInfo(r));
  }, []);
  const buscar = async () => {
    const r = await enviar<{ carpeta: string; archivos: number; emparejadas: number; sinEmparejar: string[] }>('/api/control/musica/sincronizar');
    if (!r.ok) return avisar(r.error);
    setInfo({ carpeta: r.carpeta, archivos: r.archivos, conAudio: r.emparejadas });
    setSin(r.sinEmparejar);
    avisar(`${r.emparejadas} canciones con audio de ${r.archivos} archivos.`);
    alCambiar();
  };
  return (
    <section className="tarjeta">
      <h2 className="grande" style={{ fontSize: 24 }}>Música propia</h2>
      <p className="nota">Copia tus archivos (mp3, m4a, wav, ogg, flac) a esta carpeta y nómbralos «Artista - Título.mp3» o «Título - Artista.mp3». Reproducirlos es opcional: sin audio, la canción suena en Spotify.</p>
      {info && <p><code style={{ overflowWrap: 'anywhere' }}>{info.carpeta}</code><br />{info.archivos} archivos · {info.conAudio} canciones con audio</p>}
      <button className="sec" onClick={() => void buscar()}>Buscar archivos de música</button>
      {sin.length > 0 && (
        <p className="aviso" role="status">No se han podido emparejar: {sin.join(', ')}. Revisa que el nombre coincida con una canción de la lista.</p>
      )}
    </section>
  );
}

export function Canciones({ avisar }: { avisar: (t: string) => void }) {
  const [buscar, setBuscar] = useState('');
  const [lista, setLista] = useState<Cancion[]>([]);
  const [total, setTotal] = useState(0);
  const [editando, setEditando] = useState<Cancion | null>(null);
  const [nueva, setNueva] = useState({ titulo: '', artista: '', anio: '', enlace: '' });
  const [texto, setTexto] = useState('');
  const [vista, setVista] = useState<Vista | null>(null);

  const cargar = useCallback(async () => {
    const r = await obtener<{ canciones: Cancion[]; total: number }>(`/api/control/canciones?buscar=${encodeURIComponent(buscar)}`);
    if (r.ok) {
      setLista(r.canciones);
      setTotal(r.total);
    }
  }, [buscar]);

  useEffect(() => {
    const espera = setTimeout(() => void cargar(), 200);
    return () => clearTimeout(espera);
  }, [cargar]);

  const guardar = async (c: { id?: number; titulo: string; artista: string; anio: string | number; enlace: string | null }) => {
    const r = await enviar(c.id ? '/api/control/canciones/editar' : '/api/control/canciones/anadir', c);
    if (!r.ok) return avisar(r.error), false;
    await cargar();
    return true;
  };

  const previsualizar = async () => {
    const r = await enviar<Vista>('/api/control/canciones/previsualizar', { texto });
    if (r.ok) setVista(r);
    else avisar(r.error);
  };
  const importar = async () => {
    const r = await enviar<{ anadidas: number; duplicadas: number; errores: unknown[] }>('/api/control/canciones/importar', { texto });
    if (!r.ok) return avisar(r.error);
    avisar(`Importadas ${r.anadidas}. Repetidas: ${r.duplicadas}. Con error: ${r.errores.length}.`);
    setTexto('');
    setVista(null);
    await cargar();
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="tarjeta">
        <div className="fila" style={{ justifyContent: 'space-between' }}>
          <h2 className="grande" style={{ fontSize: 24 }}>Canciones ({total})</h2>
          <div className="fila">
            <a className="boton-enlace" href="/api/control/canciones/exportar?formato=csv" download>Exportar CSV</a>
            <a className="boton-enlace" href="/api/control/canciones/exportar?formato=texto" download>Exportar texto</a>
          </div>
        </div>
        <label>Buscar por título, artista o año<input type="search" value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
        <p className="nota">Mostrando {lista.length}. Las desactivadas no salen en la partida.</p>
        <div style={{ maxHeight: '38vh', overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th scope="col" style={{ textAlign: 'left' }}>Año</th><th scope="col" style={{ textAlign: 'left' }}>Canción</th><th scope="col"><span className="solo-lectores">Acciones</span></th></tr></thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id} style={{ borderTop: '1px solid #1d171230', opacity: c.activa ? 1 : 0.55 }}>
                  <td className="grande" style={{ width: 70 }}>{c.anio}</td>
                  <td>
                    <b>{c.titulo}</b> <span className="nota">— {c.artista}{c.enlace ? ' · con enlace' : ''}{!c.activa ? ' · desactivada' : ''}</span>
                  </td>
                  <td>
                    <span className="fila" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      <button className="sec peque" onClick={() => setEditando(c)}>Editar</button>
                      <button className="sec peque" onClick={async () => { await enviar('/api/control/canciones/activar', { id: c.id, activa: !c.activa }); await cargar(); }}>{c.activa ? 'Desactivar' : 'Activar'}</button>
                      <button className="sec peque" onClick={async () => { if (window.confirm(`¿Borrar «${c.titulo}»?`)) { await enviar('/api/control/canciones/borrar', { id: c.id }); await cargar(); } }}>Borrar</button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="tarjeta">
        <h2 className="grande" style={{ fontSize: 24 }}>{editando ? 'Editar canción' : 'Añadir canción'}</h2>
        <form
          className="fila"
          key={editando?.id ?? 'nueva'}
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const datos = { titulo: String(f.get('titulo')), artista: String(f.get('artista')), anio: String(f.get('anio')), enlace: String(f.get('enlace')) || null };
            if (await guardar(editando ? { id: editando.id, ...datos } : datos)) {
              setEditando(null);
              setNueva({ titulo: '', artista: '', anio: '', enlace: '' });
            }
          }}
        >
          <label style={{ flex: '2 1 200px' }}>Título<input name="titulo" defaultValue={editando?.titulo ?? nueva.titulo} required maxLength={150} /></label>
          <label style={{ flex: '2 1 160px' }}>Artista<input name="artista" defaultValue={editando?.artista ?? nueva.artista} required maxLength={150} /></label>
          <label style={{ flex: '0 1 90px' }}>Año<input name="anio" defaultValue={editando?.anio ?? nueva.anio} inputMode="numeric" pattern="\d{4}" required /></label>
          <label style={{ flex: '2 1 220px' }}>Enlace de la canción en Spotify (opcional: si no, se busca por título y artista)<input name="enlace" defaultValue={editando?.enlace ?? nueva.enlace} /></label>
          <button type="submit">{editando ? 'Guardar' : 'Añadir'}</button>
          {editando && <button type="button" className="sec" onClick={() => setEditando(null)}>Cancelar</button>}
        </form>
      </section>

      <MusicaPropia avisar={avisar} alCambiar={() => void cargar()} />

      <section className="tarjeta">
        <h2 className="grande" style={{ fontSize: 24 }}>Importar</h2>
        <p className="nota">Una canción por línea: <code>título; artista; año; enlace</code> (el enlace es opcional). Pega el texto o escribe aquí.</p>
        <textarea rows={5} value={texto} onChange={(e) => { setTexto(e.target.value); setVista(null); }} aria-label="Texto a importar" />
        <div className="fila" style={{ marginTop: 8 }}>
          <button className="sec" disabled={texto.trim() === ''} onClick={() => void previsualizar()}>Vista previa</button>
          <button disabled={!vista || vista.nuevas.length === 0} onClick={() => void importar()}>Importar {vista ? vista.nuevas.length : ''}</button>
        </div>
        {vista && (
          <div role="status" style={{ marginTop: 10 }}>
            <p><b>{vista.nuevas.length}</b> nuevas · <b>{vista.duplicadas.length}</b> repetidas · <b>{vista.errores.length}</b> con error</p>
            {vista.errores.length > 0 && (
              <ul>{vista.errores.map((e) => <li key={e.linea}>Línea {e.linea}: {e.error} <span className="nota">«{e.texto}»</span></li>)}</ul>
            )}
            {vista.duplicadas.length > 0 && (
              <p className="nota">Repetidas (se saltan): {vista.duplicadas.map((d) => d.fila.titulo).join(', ')}</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
