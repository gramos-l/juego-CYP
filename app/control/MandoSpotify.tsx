import { useCallback, useEffect, useState } from 'react';
import { enviar, obtener } from './api';

interface Estado {
  estado: 'cerrado' | 'reproduciendo' | 'pausado' | 'parado';
  pista: string;
  volumen: number;
}

/** Idéntico al id numérico del catálogo: las canciones de la partida se llaman `c123`. */
export const idNumerico = (cancionId: string): number => Number(cancionId.replace(/^c/, ''));

/** Pone a sonar una canción en la app de Spotify del Mac. */
export async function reproducirEnSpotify(cancionId: string, avisar: (texto: string) => void): Promise<void> {
  const r = await enviar('/api/control/spotify', { orden: 'reproducir', id: idNumerico(cancionId) });
  if (!r.ok) avisar(r.error);
}

const ETIQUETA: Record<Estado['estado'], string> = {
  cerrado: 'Spotify está cerrado',
  reproduciendo: 'Sonando',
  pausado: 'En pausa',
  parado: 'Parado',
};

/**
 * Mando de la app de Spotify del Mac: reproducir la canción de la prueba, pausa, anterior, siguiente y volumen.
 * Consulta el estado cada pocos segundos mientras está en pantalla (y la pestaña es visible).
 */
export function MandoSpotify({ cancionId, avisar }: { cancionId?: string | undefined; avisar: (texto: string) => void }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [volumen, setVolumen] = useState<number | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);

  const refrescar = useCallback(async () => {
    const r = await obtener<{ datos: Estado }>('/api/control/spotify/estado');
    if (r.ok) {
      setEstado(r.datos);
      setFallo(null);
      setVolumen((actual) => actual ?? r.datos.volumen);
    } else setFallo(r.error);
  }, []);

  useEffect(() => {
    void refrescar();
    const t = setInterval(() => document.visibilityState === 'visible' && void refrescar(), 3000);
    return () => clearInterval(t);
  }, [refrescar]);

  const mandar = async (cuerpo: Record<string, unknown>) => {
    const r = await enviar('/api/control/spotify', cuerpo);
    if (!r.ok) avisar(r.error);
    setTimeout(() => void refrescar(), 400); // Spotify tarda un instante en cambiar de estado
  };

  const sonando = estado?.estado === 'reproduciendo';
  return (
    <div className="mando" role="group" aria-label="Mando de Spotify">
      <style>{CSS}</style>
      <div className="fila">
        {cancionId && (
          <button className="peque" onClick={() => void mandar({ orden: 'reproducir', id: idNumerico(cancionId) })}>▶ Poner esta canción</button>
        )}
        <button className="sec peque" aria-label="Canción anterior" onClick={() => void mandar({ orden: 'anterior' })}>⏮</button>
        <button className="sec peque" aria-label={sonando ? 'Pausar' : 'Reanudar'} onClick={() => void mandar({ orden: 'alternar' })}>{sonando ? '⏸ Pausa' : '▶ Seguir'}</button>
        <button className="sec peque" aria-label="Canción siguiente" onClick={() => void mandar({ orden: 'siguiente' })}>⏭</button>
        <label className="fila" style={{ gap: 6 }}>Volumen
          <input
            type="range" min={0} max={100} step={5} value={volumen ?? 50} style={{ width: 100 }}
            onChange={(e) => setVolumen(Number(e.target.value))}
            onPointerUp={(e) => { if (volumen !== null) void mandar({ orden: 'volumen', volumen }); e.currentTarget.blur(); }}
            onKeyUp={(e) => { if (e.key.startsWith('Arrow') && volumen !== null) void mandar({ orden: 'volumen', volumen }); }}
          />
        </label>
      </div>
      <p className="nota" role="status" style={{ margin: 0 }}>
        {fallo ?? (estado ? `${ETIQUETA[estado.estado]}${estado.pista ? `: ${estado.pista}` : ''}` : 'Mirando Spotify…')}
      </p>
    </div>
  );
}

const CSS = `
  .mando { display: grid; gap: 6px; padding: 8px 10px; border-radius: 12px; background: #e9f4ec; border: 2px solid #1f7a4a55; }
`;
