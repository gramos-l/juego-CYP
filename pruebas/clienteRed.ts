import { request } from 'node:http';
import WebSocket from 'ws';

/** Sockets abiertos por las pruebas: cada prueba los cierra al terminar. */
export const sockets: WebSocket[] = [];


export interface RespuestaHttp {
  estado: number;
  cuerpo: any;
}

export function pedir(
  puerto: number,
  metodo: 'GET' | 'POST',
  ruta: string,
  cuerpo?: unknown,
  cabeceras: Record<string, string> = {},
): Promise<RespuestaHttp> {
  return new Promise((resolver, rechazar) => {
    const datos = cuerpo === undefined ? undefined : JSON.stringify(cuerpo);
    const req = request(
      {
        host: '127.0.0.1',
        port: puerto,
        method: metodo,
        path: ruta,
        headers: { ...(datos ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(datos) } : {}), ...cabeceras },
      },
      (res) => {
        let texto = '';
        res.on('data', (c) => (texto += c));
        res.on('end', () => {
          let json: unknown = texto;
          try {
            json = JSON.parse(texto);
          } catch {
            /* no era JSON */
          }
          resolver({ estado: res.statusCode ?? 0, cuerpo: json });
        });
      },
    );
    req.on('error', rechazar);
    if (datos) req.write(datos);
    req.end();
  });
}

export interface Cliente {
  socket: WebSocket;
  /** Todo lo recibido, tal cual llegó por la red. */
  crudos: string[];
  mensajes: any[];
  esperar: (predicado: (m: any) => boolean, ms?: number) => Promise<any>;
  enviar: (m: unknown) => void;
}

export function conectar(puerto: number, ruta: string, origen?: string, host?: string): Promise<Cliente> {
  return new Promise((resolver, rechazar) => {
    const cabeceras: Record<string, string> = {};
    if (origen) cabeceras.Origin = origen;
    if (host) cabeceras.Host = host;
    const socket = new WebSocket(`ws://127.0.0.1:${puerto}${ruta}`, { headers: cabeceras });
    sockets.push(socket);
    const cliente: Cliente = {
      socket,
      crudos: [],
      mensajes: [],
      esperar: (predicado, ms = 2000) =>
        new Promise((ok, fallo) => {
          const previo = cliente.mensajes.find(predicado);
          if (previo) return ok(previo);
          const temporizador = setTimeout(() => fallo(new Error('Tiempo agotado esperando un mensaje')), ms);
          socket.on('message', () => {
            const m = cliente.mensajes.find(predicado);
            if (m) {
              clearTimeout(temporizador);
              ok(m);
            }
          });
        }),
      enviar: (m) => socket.send(JSON.stringify(m)),
    };
    socket.on('message', (d) => {
      const texto = d.toString();
      cliente.crudos.push(texto);
      cliente.mensajes.push(JSON.parse(texto));
    });
    socket.once('open', () => resolver(cliente));
    socket.once('unexpected-response', (_req, res) => rechazar(Object.assign(new Error(`HTTP ${res.statusCode}`), { estado: res.statusCode })));
    socket.once('error', rechazar);
  });
}

export const cerrado = (c: Cliente): Promise<number> =>
  new Promise((ok) => (c.socket.readyState === WebSocket.CLOSED ? ok(0) : c.socket.once('close', (codigo) => ok(codigo))));

