import { useMemo, type CSSProperties } from 'react';
import type { CancionPublica, EquipoPublico } from '../../servidor/vistas';
import type { JugadorPublico } from '../../servidor/juego';
import { colorDeEquipo, iniciales } from './equipos';

type ConVariable = CSSProperties & { '--t'?: string };

export function Avatar({ nombre, equipoId, fotoUrl = null }: { nombre: string; equipoId: string; fotoUrl?: string | null }) {
  const color = colorDeEquipo(equipoId);
  const estilo: ConVariable = { '--t': color.fondo };
  return (
    <span className="av" style={estilo} title={nombre} aria-label={nombre}>
      {fotoUrl ? <img src={fotoUrl} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} /> : iniciales(nombre)}
    </span>
  );
}

export function Avatares({ jugadores, equipoId, max = 8 }: { jugadores: readonly JugadorPublico[]; equipoId: string; max?: number }) {
  const del = jugadores.filter((j) => j.equipoId === equipoId);
  return (
    <span className="avs">
      {del.slice(0, max).map((j, i) => (
        <Avatar key={`${j.nombre}-${i}`} nombre={j.nombre} equipoId={equipoId} fotoUrl={j.fotoUrl} />
      ))}
      {del.length > max && <span className="av" style={{ '--t': '#3f3f46' } as ConVariable}>+{del.length - max}</span>}
    </span>
  );
}

/** Marcador: un equipo por fila, con puntos y señal de a quién le toca (borde y texto, no solo color). */
export function Marcador({ equipos, enTurno, jugadores }: { equipos: readonly EquipoPublico[]; enTurno: string | null; jugadores: readonly JugadorPublico[] }) {
  return (
    <div style={{ display: 'grid', gap: 10 }} role="list" aria-label="Marcador">
      {equipos.map((e) => {
        const estilo: ConVariable = { '--t': colorDeEquipo(e.id).fondo };
        return (
          <div key={e.id} role="listitem" className={`eq${e.id === enTurno ? ' turno' : ''}`} style={estilo}>
            <div>
              <b>{e.nombre}</b>
              {e.id === enTurno && <span className="nota"> · su turno</span>}
              <div>
                <Avatares jugadores={jugadores} equipoId={e.id} max={5} />
              </div>
            </div>
            <span className="grande" aria-label={`${e.puntos} puntos`}>{e.puntos}</span>
          </div>
        );
      })}
    </div>
  );
}

interface ListaProps {
  canciones: ReadonlyArray<{ id: string; titulo: string; artista: string; anio?: number }>;
}

/** Las canciones de la prueba de Cronología. Con `anio` (en la solución) se enseña el año de cada una. */
export function ListaCanciones({ canciones }: ListaProps) {
  return (
    <ol className="trio">
      {canciones.map((c, i) => (
        <li key={c.id} className="cancion">
          <span className="grande">{c.anio ?? i + 1}</span>
          <span>
            <b>{c.titulo}</b>
            <br />
            {c.artista}
          </span>
        </li>
      ))}
    </ol>
  );
}

interface OrdenarProps {
  canciones: ReadonlyArray<{ id: string; titulo: string; artista: string }>;
  /** Ids en el orden elegido ahora, de la más antigua a la más nueva. */
  orden: readonly string[];
  alMover: (desde: number, hasta: number) => void;
  bloqueado: boolean;
}

/** Ordenar las tres canciones con los botones de subir y bajar (sin arrastrar: funciona bien con el dedo). */
export function OrdenarCanciones({ canciones, orden, alMover, bloqueado }: OrdenarProps) {
  const porId = new Map(canciones.map((c) => [c.id, c]));
  return (
    <div style={{ display: 'grid', gap: 6, width: '100%' }}>
      <p className="nota" style={{ margin: 0, textAlign: 'left' }}>Arriba la más antigua, abajo la más nueva.</p>
      <ol className="trio">
        {orden.map((id, i) => {
          const c = porId.get(id);
          if (!c) return null;
          return (
            <li key={id} className="cancion ordenable">
              <span className="grande">{i + 1}</span>
              <span>
                <b>{c.titulo}</b>
                <br />
                {c.artista}
              </span>
              <span className="flechas">
                <button type="button" className="sec peque" disabled={bloqueado || i === 0} aria-label={`Subir ${c.titulo}`} onClick={() => alMover(i, i - 1)}>▲</button>
                <button type="button" className="sec peque" disabled={bloqueado || i === orden.length - 1} aria-label={`Bajar ${c.titulo}`} onClick={() => alMover(i, i + 1)}>▼</button>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Confeti con CSS puro. Con «reducir movimiento» no se anima (la regla global lo desactiva). */
export function Confeti({ cantidad = 70 }: { cantidad?: number }) {
  const piezas = useMemo(
    () =>
      Array.from({ length: cantidad }, (_, i) => ({
        i,
        izq: Math.random() * 100,
        retraso: Math.random() * 1.6,
        duracion: 2.6 + Math.random() * 2.2,
        color: ['#ffd968', '#d8323c', '#fff8e8', '#3c9c69', '#e9b949', '#b3202a'][i % 6] as string,
        giro: Math.random() * 720 - 360,
      })),
    [cantidad],
  );
  return (
    <div className="confeti" aria-hidden="true" style={{ position: 'fixed', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 20 }}>
      <style>{`@keyframes cae{from{transform:translateY(-6vh) rotate(0)}to{transform:translateY(108vh) rotate(var(--g))}}`}</style>
      {piezas.map((p) => (
        <span
          key={p.i}
          style={{
            position: 'absolute', top: 0, left: `${p.izq}%`, width: 12, height: 18, background: p.color, borderRadius: 2,
            animation: `cae ${p.duracion}s ${p.retraso}s ease-in forwards`, ['--g' as string]: `${p.giro}deg`, opacity: 0.95,
          }}
        />
      ))}
    </div>
  );
}
