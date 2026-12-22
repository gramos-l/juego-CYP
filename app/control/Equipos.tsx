import { useState } from 'react';
import type { MensajeControl } from '../../servidor/juego';
import { colorDeEquipo } from '../compartido/equipos';
import { enviar } from './api';

export function Equipos({ datos, avisar }: { datos: MensajeControl; avisar: (t: string) => void }) {
  const [nombre, setNombre] = useState('');
  const [equipoId, setEquipoId] = useState(datos.equipos[0]?.id ?? 'e1');

  const llamar = async (ruta: string, cuerpo: unknown) => {
    const r = await enviar(ruta, cuerpo);
    if (!r.ok) avisar(r.error);
    return r.ok;
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section className="tarjeta fila" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 className="grande" style={{ fontSize: 24 }}>Entrada de jugadores</h2>
          <p style={{ margin: 0 }}>{datos.entradaAbierta ? 'Abierta: quien llegue tarde puede entrar.' : 'Cerrada: solo vuelven los que ya estaban.'}</p>
        </div>
        <div className="fila">
          <button className="sec" onClick={() => void llamar('/api/control/sala/entrada', { abierta: !datos.entradaAbierta })}>
            {datos.entradaAbierta ? 'Cerrar la entrada' : 'Abrir la entrada'}
          </button>
          <button className="sec" onClick={() => void llamar('/api/control/sala/repartir', {})}>Repartir al azar</button>
        </div>
      </section>

      <section className="tarjeta">
        <h2 className="grande" style={{ fontSize: 24 }}>Añadir a alguien sin móvil</h2>
        <form
          className="fila"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await llamar('/api/control/sala/anadir', { nombre, equipoId })) setNombre('');
          }}
        >
          <label style={{ flex: '1 1 200px' }}>Nombre<input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={30} required /></label>
          <label>Equipo
            <select value={equipoId} onChange={(e) => setEquipoId(e.target.value)}>
              {datos.equipos.map((q) => <option key={q.id} value={q.id}>{q.nombre}</option>)}
            </select>
          </label>
          <button type="submit" style={{ alignSelf: 'end' }}>Añadir</button>
        </form>
      </section>

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))' }}>
        {datos.equipos.map((e) => {
          const gente = datos.jugadores.filter((j) => j.equipoId === e.id);
          return (
            <section key={e.id} className="tarjeta" style={{ borderTop: `16px solid ${colorDeEquipo(e.id).fondo}` }}>
              <h3>{e.nombre} <span className="nota">({gente.length}/10)</span></h3>
              {gente.length === 0 && <p className="nota">Nadie todavía.</p>}
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
                {gente.map((j) => (
                  <li key={j.id} className="fila" style={{ justifyContent: 'space-between' }}>
                    <span style={{ flex: '1 1 120px', overflowWrap: 'anywhere' }}>
                      {j.nombre}{!j.conMovil && <span className="nota"> · sin móvil</span>}
                    </span>
                    <select aria-label={`Equipo de ${j.nombre}`} value={j.equipoId} style={{ width: 'auto' }} onChange={(ev) => void llamar('/api/control/sala/cambiar', { jugadorId: j.id, equipoId: ev.target.value })}>
                      {datos.equipos.map((q) => <option key={q.id} value={q.id}>{q.nombre}</option>)}
                    </select>
                    <button
                      className="sec peque"
                      onClick={() => {
                        const nuevo = window.prompt(`Nuevo nombre para ${j.nombre}`, j.nombre);
                        if (nuevo !== null) void llamar('/api/control/sala/renombrar', { jugadorId: j.id, nombre: nuevo });
                      }}
                    >Renombrar</button>
                    {j.fotoUrl && <button className="sec peque" onClick={() => void llamar('/api/control/sala/quitar-foto', { jugadorId: j.id })}>Quitar foto</button>}
                    <button className="sec peque" onClick={() => window.confirm(`¿Quitar a ${j.nombre}?`) && void llamar('/api/control/sala/quitar', { jugadorId: j.id })}>Quitar</button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
