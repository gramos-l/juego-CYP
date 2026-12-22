import { useCallback, useEffect, useState } from 'react';
import { enviar, obtener } from './api';

interface CancionBoda {
  id: number;
  quien: string;
  titulo: string;
  artista: string;
  origen: 'ganador' | 'apuntada';
}

export function Boda({ avisar, version }: { avisar: (t: string) => void; version: unknown }) {
  const [lista, setLista] = useState<CancionBoda[]>([]);
  const cargar = useCallback(async () => {
    const r = await obtener<{ canciones: CancionBoda[] }>('/api/control/boda');
    if (r.ok) setLista(r.canciones);
  }, []);
  // `version` cambia cuando llega un estado nuevo (por ejemplo, un ganador apunta su canción).
  useEffect(() => void cargar(), [cargar, version]);

  const copiar = async () => {
    const texto = lista.map((c) => `${c.titulo} - ${c.artista}`).join('\n');
    try {
      await navigator.clipboard.writeText(texto);
      avisar('Lista copiada.');
    } catch {
      avisar('No se pudo copiar: usa «Exportar texto».');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="tarjeta">
        <div className="fila" style={{ justifyContent: 'space-between' }}>
          <h2 className="grande" style={{ fontSize: 24 }}>Canciones para la boda ({lista.length})</h2>
          <div className="fila">
            <button className="sec peque" disabled={lista.length === 0} onClick={() => void copiar()}>Copiar</button>
            <a className="boton-enlace" href="/api/control/boda/exportar?formato=texto" download>Exportar texto</a>
            <a className="boton-enlace" href="/api/control/boda/exportar?formato=csv" download>Exportar CSV</a>
          </div>
        </div>
        <p className="nota">Las eligen las personas del equipo ganador desde el móvil, o las apuntas tú durante la fiesta.</p>
        {lista.length === 0 && <p>Todavía no hay ninguna.</p>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          {lista.map((c) => (
            <li key={c.id} className="fila" style={{ justifyContent: 'space-between' }}>
              <span style={{ flex: '1 1 240px', overflowWrap: 'anywhere' }}>
                <b>{c.titulo}</b> — {c.artista} <span className="nota">· {c.quien}</span>
              </span>
              <button className="sec peque" onClick={async () => { if (window.confirm(`¿Quitar «${c.titulo}» de la lista?`)) { await enviar('/api/control/boda/borrar', { id: c.id }); await cargar(); } }}>Quitar</button>
            </li>
          ))}
        </ul>
      </section>

      <section className="tarjeta">
        <h2 className="grande" style={{ fontSize: 24 }}>Apuntar una canción</h2>
        <form
          className="fila"
          onSubmit={async (e) => {
            e.preventDefault();
            const formulario = e.currentTarget;
            const f = new FormData(formulario);
            const r = await enviar('/api/control/boda/apuntar', { titulo: f.get('titulo'), artista: f.get('artista') });
            if (r.ok) formulario.reset();
            else avisar(r.error);
            await cargar();
          }}
        >
          <label style={{ flex: '2 1 220px' }}>Título<input name="titulo" required maxLength={150} /></label>
          <label style={{ flex: '2 1 180px' }}>Artista<input name="artista" required maxLength={150} /></label>
          <button type="submit" style={{ alignSelf: 'end' }}>Apuntar</button>
        </form>
      </section>
    </div>
  );
}
