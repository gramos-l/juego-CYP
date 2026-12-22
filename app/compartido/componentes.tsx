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

interface LineaProps {
  canciones: readonly CancionPublica[];
  /** Si se da, aparecen huecos pulsables entre canciones y `seleccion` marca el elegido. */
  seleccion?: number | null;
  alSeleccionar?: ((indice: number) => void) | undefined;
}

/** Línea temporal del equipo. Los huecos se numeran desde 0 (antes de la primera canción). */
export function LineaTemporal({ canciones, seleccion = null, alSeleccionar }: LineaProps) {
  const hueco = (i: number) =>
    alSeleccionar && (
      <li key={`h${i}`}>
        <button type="button" className="hueco" aria-pressed={seleccion === i} onClick={() => alSeleccionar(i)}>
          {i === 0 ? 'Aquí, la más antigua' : i === canciones.length ? 'Aquí, la más reciente' : 'Aquí en medio'}
        </button>
      </li>
    );
  return (
    <ol className="linea">
      {hueco(0)}
      {canciones.map((c, i) => (
        <FragmentoCancion key={c.id} cancion={c}>
          {hueco(i + 1)}
        </FragmentoCancion>
      ))}
    </ol>
  );
}

function FragmentoCancion({ cancion, children }: { cancion: CancionPublica; children: React.ReactNode }) {
  return (
    <>
      <li className="cancion">
        <span className="grande">{cancion.anio}</span>
        <span>
          <b>{cancion.titulo}</b>
          <br />
          <small>{cancion.artista}</small>
        </span>
      </li>
      {children}
    </>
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
        color: ['#ffcb2e', '#cf2424', '#1c46c4', '#ff8fbf', '#ff7a1a', '#0f7a4a'][i % 6] as string,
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
