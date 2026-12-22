import { useEffect, useState } from 'react';
import type { RelojPublico } from '../../servidor/juego';

export interface Cuenta {
  ms: number;
  /** Segundos que se muestran (hacia arriba: «0» solo cuando se acabó). */
  segundos: number;
  corriendo: boolean;
  agotado: boolean;
}

/** Cuenta atrás local a partir de lo que dijo el servidor, que es quien manda el reloj. */
export function useCuenta(reloj: RelojPublico | undefined, recibidoEn: number): Cuenta {
  const [ahora, setAhora] = useState(() => Date.now());
  const corriendo = reloj?.estado === 'corriendo';

  useEffect(() => {
    if (!corriendo) return;
    const id = setInterval(() => setAhora(Date.now()), 100);
    return () => clearInterval(id);
  }, [corriendo, recibidoEn]);

  if (!reloj) return { ms: 0, segundos: 0, corriendo: false, agotado: false };
  const transcurrido = corriendo ? Math.max(0, ahora - recibidoEn) : 0;
  const ms = Math.max(0, reloj.restanteMs - transcurrido);
  return { ms, segundos: Math.ceil(ms / 1000), corriendo, agotado: corriendo && ms <= 0 };
}
