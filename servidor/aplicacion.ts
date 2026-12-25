import { ClienteSpotify, almacenEnArchivo, type Red } from './spotify/cliente';
import { ServicioSpotify } from './spotify/servicio';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CANCIONES_POR_ORDEN, CONFIG_POR_DEFECTO, PRUEBAS, tieneDecadaJugable, validarConfig, type Config, type Equipo } from '../juego';
import { abrirBdConCopias, crearCopia, crearCopiaSincrona, listarCopias, restaurarCopia } from './copias';
import type { Boda } from './boda';
import { Catalogo } from './catalogoBd';
import { Juego } from './juego';
import { Sala, limpiarNombre } from './sala';
import { Sesion } from './sesion';

export interface Rutas {
  raiz: string;
  bd: string;
  copias: string;
  fotos: string;
  musica: string;
  registros: string;
  spotify: string;
}

export function rutasDe(raiz: string): Rutas {
  return {
    raiz,
    bd: join(raiz, 'ruleta.sqlite'),
    copias: join(raiz, 'copias'),
    fotos: join(raiz, 'fotos'),
    musica: join(raiz, 'musica'),
    registros: join(raiz, 'registros'),
    spotify: join(raiz, 'spotify.json'),
  };
}

export type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface InfoCopia {
  nombre: string;
}

export interface OpcionesAplicacion {
  /** Contenido de canciones.csv, para cargar la lista la primera vez. */
  csvInicial?: string;
  ahora?: () => number;
  /** Red para hablar con Spotify. Las pruebas ponen una falsa: nunca se toca el Spotify real. */
  redSpotify?: Red;
}

/** Equipos por defecto si se abre la app sin ninguna partida guardada. */
const EQUIPOS_POR_DEFECTO = 4;

/**
 * Lo que vive mientras la app está abierta: la base de datos, el catálogo y la partida actual.
 * Restaurar una copia o borrar los datos obliga a cerrar y reabrir la base, y por eso vive aquí.
 */
export class Aplicacion {
  private db!: DatabaseSync;
  private _catalogo!: Catalogo;
  private _juego!: Juego;
  /** El servidor se engancha aquí para avisar a los móviles de que la partida cambió. */
  alCambiarJuego: () => void = () => {};

  private constructor(
    readonly rutas: Rutas,
    private readonly opciones: OpcionesAplicacion,
  ) {
    // El token vive en su propio archivo (no en la base): sobrevive a restaurar una copia y no viaja en ellas.
    const cliente = new ClienteSpotify(almacenEnArchivo(rutas.spotify), opciones.redSpotify);
    this.spotify = new ServicioSpotify(cliente, () => this.db);
  }

  static abrir(raiz: string, opciones: OpcionesAplicacion = {}): Aplicacion {
    const app = new Aplicacion(rutasDe(raiz), opciones);
    app.arrancar();
    return app;
  }

  /** La cuenta de Spotify del DJ y la pista exacta de cada canción. */
  readonly spotify: ServicioSpotify;

  get catalogo(): Catalogo {
    return this._catalogo;
  }

  get juego(): Juego {
    return this._juego;
  }

  /** La lista de la boda de la partida actual (la lista en sí es común a todas las partidas). */
  get boda(): Boda {
    return this._juego.boda;
  }

  get baseDeDatos(): DatabaseSync {
    return this.db;
  }

  /** Abre la base, carga la lista inicial si hace falta y continúa la última partida (o crea una vacía). */
  private arrancar(): void {
    for (const carpeta of [this.rutas.raiz, this.rutas.copias, this.rutas.fotos, this.rutas.musica, this.rutas.registros]) {
      mkdirSync(carpeta, { recursive: true });
    }
    this.db = abrirBdConCopias(this.rutas.bd, this.rutas.copias);
    this._catalogo = new Catalogo(this.db);
    if (this.opciones.csvInicial) this._catalogo.sembrarSiVacio(this.opciones.csvInicial);

    const sesion = this.continuarOArchivar();
    if (sesion) {
      this._juego = this.crearJuego(sesion);
      return;
    }
    const nombres = Array.from({ length: EQUIPOS_POR_DEFECTO }, (_, i) => `Equipo ${i + 1}`);
    this._juego = this.crearJuego(this.crearSesionEnEspera(nombres));
  }

  /**
   * La partida en espera que se crea al arrancar cuando no hay otra que continuar. Tiene que poder crearse
   * siempre: si el servidor no arranca, el DJ no puede entrar a Control a arreglar la lista. Por eso no se
   * exige lo que sí exige «Partida nueva»: si el DJ ha desactivado casi todas las canciones se usa la lista
   * entera, y «Año de la canción» solo entra si alguna de esas canciones es de 1950 a 2029.
   * Solo falla si la lista entera tiene menos de 3 canciones (y vacía se vuelve a cargar la inicial).
   */
  private crearSesionEnEspera(nombres: readonly string[]): Sesion {
    const activas = this._catalogo.paraPartida();
    const canciones = activas.length >= CANCIONES_POR_ORDEN ? activas : this._catalogo.paraPartida({ tambienDesactivadas: true });
    const decada = CONFIG_POR_DEFECTO.pruebas.decada;
    const config: Config = {
      ...CONFIG_POR_DEFECTO,
      pruebas: { ...CONFIG_POR_DEFECTO.pruebas, decada: { ...decada, activa: decada.activa && canciones.some((c) => tieneDecadaJugable(c.anio)) } },
    };
    const creada = this.crearSesion(nombres, config, canciones);
    if (!creada.ok) throw new Error(creada.error);
    return creada.sesion;
  }

  /**
   * Continúa la última partida. Si se guardó con reglas de una versión anterior y ya no se puede
   * reproducir, no se pierde nada: se hace una copia y se empieza otra con los mismos equipos y la
   * misma lista de jugadores.
   */
  private continuarOArchivar(): Sesion | null {
    try {
      return Sesion.continuar(this.db);
    } catch {
      const antigua = this.db.prepare('SELECT id, equipos FROM partidas ORDER BY id DESC LIMIT 1').get() as
        | { id: number; equipos: string }
        | undefined;
      if (!antigua) return null;
      crearCopiaSincrona(this.db, this.rutas.copias, 'partida-no-recuperable');
      const equipos = JSON.parse(antigua.equipos) as Equipo[];
      const sesion = this.crearSesionEnEspera(equipos.map((e) => e.nombre));
      new Sala(this.db, sesion.partidaId, equipos.map((e) => e.id)).copiarDe(
        new Sala(this.db, antigua.id, equipos.map((e) => e.id)),
      );
      return sesion;
    }
  }

  private crearJuego(sesion: Sesion): Juego {
    return new Juego({ db: this.db, sesion, ...(this.opciones.ahora ? { ahora: this.opciones.ahora } : {}) });
  }

  private crearSesion(nombres: readonly string[], config: Config, canciones = this._catalogo.paraPartida()): Resultado<{ sesion: Sesion }> {
    const equipos: Equipo[] = nombres.map((nombre, i) => ({ id: `e${i + 1}`, nombre }));
    const r = Sesion.nueva(this.db, equipos, canciones, config);
    return r.ok ? { ok: true, sesion: r.sesion } : r;
  }

  /** ¿Hay una partida empezada que merezca ofrecer "continuar"? */
  partidaEnCurso(): boolean {
    return this._juego.partida.estado.fase !== 'INICIO';
  }

  /**
   * Cambia el número o los nombres de los equipos antes de empezar, sin tocar los ajustes ya elegidos.
   * Es una partida nueva con la misma configuración: la lista de jugadores se conserva y quien estaba en un
   * equipo que desaparece queda «sin equipo». Con la partida ya empezada se rechaza: habría que tirar puntos y turnos.
   */
  async cambiarEquipos(nombres: unknown): Promise<Resultado> {
    if (this.partidaEnCurso()) {
      return { ok: false, error: 'La partida ya ha empezado. Para cambiar los equipos, empieza otra desde Ajustes → Partida nueva.' };
    }
    return this.nuevaPartida(nombres, this._juego.partida.estado.config);
  }

  /** Empieza una partida nueva. Antes guarda una copia de seguridad de lo que hubiera. */
  async nuevaPartida(nombres: unknown, configParcial: Partial<Config> = {}): Promise<Resultado> {
    if (!Array.isArray(nombres)) return { ok: false, error: 'Faltan los equipos.' };
    const limpios: string[] = [];
    for (const n of nombres) {
      const limpio = limpiarNombre(n);
      if (limpio === null) return { ok: false, error: 'Cada equipo necesita un nombre de 1 a 30 caracteres.' };
      limpios.push(limpio);
    }
    const config: Config = { ...CONFIG_POR_DEFECTO, ...configParcial, pruebas: { ...CONFIG_POR_DEFECTO.pruebas } };
    for (const p of PRUEBAS) config.pruebas[p] = { ...CONFIG_POR_DEFECTO.pruebas[p], ...configParcial.pruebas?.[p] };
    const errorConfig = validarConfig(config);
    if (errorConfig) return { ok: false, error: errorConfig };

    await crearCopia(this.db, this.rutas.copias, 'inicio-partida');
    const creada = this.crearSesion(limpios, config);
    if (!creada.ok) return creada;
    const anterior = this._juego.sala;
    this._juego = this.crearJuego(creada.sesion);
    this._juego.sala.copiarDe(anterior);
    this.alCambiarJuego();
    return { ok: true };
  }

  // ---------- Copias ----------

  listarCopias(): InfoCopia[] {
    return listarCopias(this.rutas.copias).map((ruta) => ({ nombre: basename(ruta) }));
  }

  async hacerCopia(): Promise<InfoCopia> {
    const ruta = await crearCopia(this.db, this.rutas.copias, 'manual');
    return { nombre: basename(ruta) };
  }

  /** Restaura una copia por su nombre. Solo vale el nombre de un archivo de la carpeta de copias. */
  async restaurar(nombre: unknown): Promise<Resultado> {
    const elegida = listarCopias(this.rutas.copias).find((ruta) => basename(ruta) === nombre);
    if (typeof nombre !== 'string' || !elegida) return { ok: false, error: 'Esa copia no existe.' };
    this.db.close();
    let fallo: string | null = null;
    try {
      await restaurarCopia(elegida, this.rutas.bd, this.rutas.copias);
    } catch (error) {
      fallo = error instanceof Error ? error.message : 'No se pudo restaurar la copia.';
    } finally {
      // Pase lo que pase se vuelve a abrir la base: restaurarCopia no toca nada si la copia no vale.
      this.arrancar();
    }
    if (fallo !== null) return { ok: false, error: fallo };
    this.alCambiarJuego();
    return { ok: true };
  }

  /**
   * Borra la base de datos, las fotos y las copias. No toca la carpeta `musica`, porque son
   * archivos del dueño del Mac y no los creó la aplicación.
   */
  async borrarTodo(): Promise<Resultado> {
    this.db.close();
    for (const sufijo of ['', '-wal', '-shm']) rmSync(this.rutas.bd + sufijo, { force: true });
    for (const carpeta of [this.rutas.fotos, this.rutas.copias, this.rutas.registros]) {
      if (existsSync(carpeta)) rmSync(carpeta, { recursive: true, force: true });
    }
    this.arrancar();
    this.alCambiarJuego();
    return { ok: true };
  }

  cerrar(): void {
    if (this.db.isOpen) this.db.close();
  }
}
