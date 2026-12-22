import type { DatabaseSync } from 'node:sqlite';
import {
  aplicar,
  azarConSemilla,
  crearPartida,
  deshacer,
  type Accion,
  type Cancion,
  type Config,
  type Equipo,
  type Partida,
} from '../juego';
import { enTransaccion } from './bd';

/**
 * Una partida en curso y su copia en SQLite.
 *
 * Se guardan los parámetros iniciales y cada acción con su semilla. Como las reglas son
 * puras, reproducir el registro da exactamente el mismo estado: así una recarga o un cierre
 * inesperado continúan en el mismo punto.
 */

export type Entrada = { id: string; accion: Accion } | { id: string; deshacer: true };

export type Salida =
  | { ok: true; partida: Partida; duplicada: boolean }
  | { ok: false; error: string };

interface FilaPartida {
  id: number;
  codigo: string;
  equipos: string;
  canciones: string;
  config: string;
}

interface FilaAccion {
  id_cliente: string;
  tipo: 'accion' | 'deshacer';
  accion: string;
  semilla: number;
}

export interface OpcionesSesion {
  /** Genera la semilla de cada acción. Se sustituye en las pruebas. */
  semilla?: () => number;
  /** Genera el código de sala. Se sustituye en las pruebas. */
  codigo?: () => string;
}

const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I

/** Código corto para escribir a mano. Cambia con cada partida nueva. */
export function codigoAleatorio(longitud = 4): string {
  const bytes = crypto.getRandomValues(new Uint8Array(longitud));
  return Array.from(bytes, (b) => ALFABETO_CODIGO[b % ALFABETO_CODIGO.length]).join('');
}

const semillaAleatoria = (): number => Math.floor(Math.random() * 0x1_0000_0000);

export class Sesion {
  private constructor(
    private readonly db: DatabaseSync,
    readonly partidaId: number,
    readonly codigo: string,
    private actual: Partida,
    private readonly vistas: Set<string>,
    private siguienteN: number,
    private readonly semilla: () => number,
  ) {}

  get partida(): Partida {
    return this.actual;
  }

  /** Empieza una partida nueva y la guarda al momento. */
  static nueva(
    db: DatabaseSync,
    equipos: readonly Equipo[],
    canciones: readonly Cancion[],
    config: Config,
    opciones: OpcionesSesion = {},
  ): { ok: true; sesion: Sesion } | { ok: false; error: string } {
    const creada = crearPartida(equipos, canciones, config);
    if (!creada.ok) return creada;

    const codigo = (opciones.codigo ?? codigoAleatorio)();
    const id = enTransaccion(db, () => {
      // La partida activa es la más reciente; las anteriores quedan guardadas.
      const r = db
        .prepare('INSERT INTO partidas (creada, equipos, canciones, config, codigo) VALUES (?, ?, ?, ?, ?)')
        .run(new Date().toISOString(), JSON.stringify(equipos), JSON.stringify(canciones), JSON.stringify(config), codigo);
      return Number(r.lastInsertRowid);
    });
    return { ok: true, sesion: new Sesion(db, id, codigo, creada.partida, new Set(), 0, opciones.semilla ?? semillaAleatoria) };
  }

  /** Reconstruye la última partida guardada, o devuelve null si no hay ninguna. */
  static continuar(db: DatabaseSync, opciones: OpcionesSesion = {}): Sesion | null {
    const fila = db.prepare('SELECT * FROM partidas ORDER BY id DESC LIMIT 1').get() as FilaPartida | undefined;
    if (!fila) return null;

    const creada = crearPartida(
      JSON.parse(fila.equipos) as Equipo[],
      JSON.parse(fila.canciones) as Cancion[],
      JSON.parse(fila.config) as Config,
    );
    if (!creada.ok) throw new Error(`La partida guardada no es válida: ${creada.error}`);

    const filas = db
      .prepare('SELECT id_cliente, tipo, accion, semilla FROM acciones WHERE partida_id = ? ORDER BY n')
      .all(fila.id) as unknown as FilaAccion[];

    let partida = creada.partida;
    const vistas = new Set<string>();
    for (const f of filas) {
      const paso =
        f.tipo === 'deshacer'
          ? deshacer(partida)
          : aplicar(partida, JSON.parse(f.accion) as Accion, azarConSemilla(f.semilla));
      if (!paso.ok) throw new Error(`No se pudo reproducir la acción ${f.id_cliente}: ${paso.error}`);
      partida = paso.partida;
      vistas.add(f.id_cliente);
    }
    return new Sesion(db, fila.id, fila.codigo, partida, vistas, filas.length, opciones.semilla ?? semillaAleatoria);
  }

  /** ¿Ya se aplicó una acción con este id? */
  haVisto(id: string): boolean {
    return this.vistas.has(id);
  }

  /**
   * Aplica una acción y la guarda. Si el id ya se vio (doble pulsación, reintento tras
   * perder la wifi), no se aplica otra vez y se devuelve el estado actual.
   */
  ejecutar(entrada: Entrada): Salida {
    if (this.vistas.has(entrada.id)) return { ok: true, partida: this.actual, duplicada: true };

    const semilla = this.semilla();
    const resultado =
      'deshacer' in entrada ? deshacer(this.actual) : aplicar(this.actual, entrada.accion, azarConSemilla(semilla));
    if (!resultado.ok) return resultado;

    // Primero se guarda; solo si el guardado funciona se actualiza la memoria.
    enTransaccion(this.db, () => {
      this.db
        .prepare('INSERT INTO acciones (partida_id, n, id_cliente, tipo, accion, semilla) VALUES (?, ?, ?, ?, ?, ?)')
        .run(
          this.partidaId,
          this.siguienteN,
          entrada.id,
          'deshacer' in entrada ? 'deshacer' : 'accion',
          'deshacer' in entrada ? '{}' : JSON.stringify(entrada.accion),
          semilla,
        );
    });
    this.actual = resultado.partida;
    this.vistas.add(entrada.id);
    this.siguienteN += 1;
    return { ok: true, partida: this.actual, duplicada: false };
  }
}
