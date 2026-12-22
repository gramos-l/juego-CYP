import { useCallback, useEffect, useRef, useState } from 'react';

/** Códigos con los que el servidor cierra a propósito: no tiene sentido reintentar. */
const CIERRES_DEFINITIVOS = new Set([4403, 4410]);

export interface Conexion<T> {
  datos: T | null;
  /** Momento (Date.now) en que llegó el último estado, para repartir la cuenta atrás. */
  recibidoEn: number;
  conectado: boolean;
  /** Código de un cierre definitivo (4403 no autorizado, 4410 partida nueva), si lo hubo. */
  cierre: number | null;
  enviar: (mensaje: unknown) => boolean;
}

export function urlWs(ruta: string, consulta: Record<string, string> = {}): string {
  const protocolo = location.protocol === 'https:' ? 'wss' : 'ws';
  const q = new URLSearchParams(consulta).toString();
  return `${protocolo}://${location.host}${ruta}${q ? `?${q}` : ''}`;
}

/**
 * Conexión WebSocket que se rehace sola (bloqueo del móvil, wifi que se va, servidor reiniciado)
 * y que reconecta al momento cuando la página vuelve a verse.
 */
export function useConexion<T>(url: string | null, alMensaje?: (m: Record<string, unknown>) => void): Conexion<T> {
  const [datos, setDatos] = useState<T | null>(null);
  const [recibidoEn, setRecibidoEn] = useState(0);
  const [conectado, setConectado] = useState(false);
  const [cierre, setCierre] = useState<number | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const callback = useRef(alMensaje);
  callback.current = alMensaje;

  useEffect(() => {
    if (!url) return;
    let vivo = true;
    let intentos = 0;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    let latido: ReturnType<typeof setInterval> | undefined;

    const abrir = () => {
      if (!vivo) return;
      const ws = new WebSocket(url);
      socket.current = ws;
      ws.onopen = () => {
        intentos = 0;
        setConectado(true);
        latido = setInterval(() => ws.readyState === ws.OPEN && ws.send('{"tipo":"ping"}'), 20_000);
      };
      ws.onmessage = (evento) => {
        let m: Record<string, unknown>;
        try {
          m = JSON.parse(String(evento.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (m.tipo === 'estado') {
          setDatos(m.datos as T);
          setRecibidoEn(Date.now());
        }
        callback.current?.(m);
      };
      ws.onclose = (evento) => {
        clearInterval(latido);
        setConectado(false);
        if (!vivo) return;
        if (CIERRES_DEFINITIVOS.has(evento.code)) {
          setCierre(evento.code);
          return;
        }
        intentos += 1;
        temporizador = setTimeout(abrir, Math.min(500 * 2 ** (intentos - 1), 5000));
      };
    };

    const alVolver = () => {
      if (document.visibilityState !== 'visible') return;
      const ws = socket.current;
      if (!ws || ws.readyState === ws.CLOSED) {
        clearTimeout(temporizador);
        abrir();
      }
    };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('online', alVolver);
    abrir();

    return () => {
      vivo = false;
      clearTimeout(temporizador);
      clearInterval(latido);
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('online', alVolver);
      socket.current?.close();
    };
  }, [url]);

  const enviar = useCallback((mensaje: unknown): boolean => {
    const ws = socket.current;
    if (!ws || ws.readyState !== ws.OPEN) return false;
    ws.send(JSON.stringify(mensaje));
    return true;
  }, []);

  return { datos, recibidoEn, conectado, cierre, enviar };
}

/** Identificador aleatorio. `crypto.randomUUID` no existe en HTTP, así que se usa getRandomValues. */
export function idAleatorio(bytes = 16): string {
  const datos = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(datos, (b) => b.toString(16).padStart(2, '0')).join('');
}
