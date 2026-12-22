import { useState } from 'react';
import type { Jugador } from '../../servidor/sala';
import type { MensajeControl } from '../../servidor/juego';
import { colorDeEquipo } from '../compartido/equipos';
import { enviar } from './api';

export function Equipos({ datos, avisar }: { datos: MensajeControl; avisar: (t: string) => void }) {
  const [texto, setTexto] = useState('');
  const sinEquipo = datos.jugadores.filter((j) => j.equipoId === '');
  const conMovil = datos.jugadores.filter((j) => j.conMovil).length;

  const llamar = async (ruta: string, cuerpo: unknown) => {
    const r = await enviar(ruta, cuerpo);
    if (!r.ok) avisar(r.error);
    return r.ok;
  };

  const anadir = async () => {
    const r = await enviar<{ anadidos: number; errores: string[] }>('/api/control/sala/anadir-varios', { texto });
    if (!r.ok) return avisar(r.error);
    if (r.errores.length > 0) avisar(r.errores.join(' '));
    if (r.anadidos > 0) setTexto('');
  };

  const fila = (j: Jugador & { fotoUrl: string | null }) => (
    <li key={j.id} className="fila" style={{ borderTop: '1px solid #1d171230', paddingTop: 8 }}>
      <span style={{ flex: '1 1 130px', overflowWrap: 'anywhere' }}>
        <b>{j.nombre}</b>
        <span className="nota">{j.conMovil ? ' · dentro' : ''}</span>
      </span>
      <select aria-label={`Equipo de ${j.nombre}`} value={j.equipoId} style={{ width: 'auto' }} onChange={(ev) => void llamar('/api/control/sala/cambiar', { jugadorId: j.id, equipoId: ev.target.value })}>
        <option value="">Sin equipo</option>
        {datos.equipos.map((q) => <option key={q.id} value={q.id}>{q.nombre}</option>)}
      </select>
      {j.conMovil && (
        <button className="sec peque" title="Suelta su móvil para que otra persona pueda elegir este nombre" onClick={() => void llamar('/api/control/sala/liberar', { jugadorId: j.id })}>Liberar</button>
      )}
      <button
        className="sec peque"
        onClick={() => {
          const nuevo = window.prompt(`Nuevo nombre para ${j.nombre}`, j.nombre);
          if (nuevo !== null) void llamar('/api/control/sala/renombrar', { jugadorId: j.id, nombre: nuevo });
        }}
      >Renombrar</button>
      {j.fotoUrl && <button className="sec peque" onClick={() => void llamar('/api/control/sala/quitar-foto', { jugadorId: j.id })}>Quitar foto</button>}
      <button className="sec peque" onClick={() => window.confirm(`¿Quitar a ${j.nombre} de la lista?`) && void llamar('/api/control/sala/quitar', { jugadorId: j.id })}>Quitar</button>
    </li>
  );
  const lista = { listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'grid', gap: 8 } as const;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
        <div className="fila" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 className="grande" style={{ fontSize: 26 }}>Lista de jugadores: {datos.jugadores.length}</h2>
            <p style={{ margin: 0 }}>Solo pueden jugar las personas de esta lista. Al escanear el QR, cada una elige su nombre. Han entrado {conMovil}.</p>
          </div>
          <button className="sec" onClick={() => void llamar('/api/control/sala/entrada', { abierta: !datos.entradaAbierta })}>
            {datos.entradaAbierta ? 'Cerrar la entrada' : 'Abrir la entrada'}
          </button>
        </div>
        <form
          className="fila"
          style={{ alignItems: 'end' }}
          onSubmit={(e) => {
            e.preventDefault();
            void anadir();
          }}
        >
          <label style={{ flex: '1 1 260px' }}>
            Añadir jugadores (uno por línea o separados por comas)
            <textarea rows={2} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={6000} required />
          </label>
          <button type="submit">Añadir</button>
        </form>
        {!datos.entradaAbierta && <p className="aviso">La entrada está cerrada: solo vuelven los que ya estaban dentro.</p>}
      </section>

      <section className="tarjeta">
        <div className="fila" style={{ justifyContent: 'space-between' }}>
          <h2 className="grande" style={{ fontSize: 26 }}>{sinEquipo.length > 0 ? `Sin equipo: ${sinEquipo.length}` : 'Todos tienen equipo'}</h2>
          <div className="fila">
            <button disabled={datos.jugadores.length === 0} onClick={() => (sinEquipo.length === datos.jugadores.length || window.confirm('¿Repartir de nuevo a todos al azar?')) && void llamar('/api/control/sala/repartir', {})}>Repartir a todos al azar</button>
            <button className="sec" disabled={sinEquipo.length === datos.jugadores.length} onClick={() => window.confirm('¿Dejar a todos sin equipo?') && void llamar('/api/control/sala/deshacer-equipos', {})}>Deshacer equipos</button>
          </div>
        </div>
        {sinEquipo.length > 0 && <ul style={{ ...lista, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 470px), 1fr))', columnGap: 28 }}>{sinEquipo.map(fila)}</ul>}
      </section>

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 470px), 1fr))' }}>
        {datos.equipos.map((e) => {
          const gente = datos.jugadores.filter((j) => j.equipoId === e.id);
          return (
            <section key={e.id} className="tarjeta" style={{ borderTop: `16px solid ${colorDeEquipo(e.id).fondo}` }}>
              <h3>{e.nombre} <span className="nota">({gente.length}/10)</span></h3>
              {gente.length === 0 ? <p className="nota">Nadie todavía.</p> : <ul style={lista}>{gente.map(fila)}</ul>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
