/**
 * Spotify del DJ: empareja cada canción de la lista con su pista exacta y la pone en la app de Spotify del Mac.
 *
 * La coherencia descansa en una sola regla: lo que suena es siempre la pista que se guardó para esa canción
 * (comprobada por título y artista, o elegida a mano por el DJ). Nunca se pone una búsqueda ni «lo siguiente».
 */
import type { DatabaseSync } from 'node:sqlite';
import type { CancionGuardada } from '../catalogoBd';
import type { ClienteSpotify, Resultado } from './cliente';
import { elegir, idDePista, type Candidato } from './emparejar';

export type EstadoPista = 'ok' | 'manual' | 'no-encontrada';

/** La pista de Spotify de una canción de la lista. */
export interface Pista {
  cancionId: number;
  estado: EstadoPista;
  uri: string | null;
  titulo: string | null;
  artista: string | null;
}

/** Lo que está sonando ahora en la cuenta del DJ. */
export interface Reproduccion {
  sonando: boolean;
  uri: string | null;
  titulo: string | null;
  artista: string | null;
  volumen: number | null;
  dispositivo: string | null;
}

/** Si cambia el título, el artista o el enlace de una canción, su pista se vuelve a buscar. */
const huellaDe = (c: CancionGuardada) => JSON.stringify([c.titulo, c.artista, c.enlace]);

interface Fila {
  cancion_id: number;
  huella: string;
  estado: EstadoPista;
  uri: string | null;
  titulo: string | null;
  artista: string | null;
}

const aCandidato = (t: Record<string, unknown>): Candidato | null => {
  const artistas = Array.isArray(t.artists) ? t.artists.map((a) => String((a as { name?: unknown }).name ?? '')) : [];
  return typeof t.uri === 'string' && typeof t.name === 'string' ? { uri: t.uri, titulo: t.name, artistas } : null;
};

export class ServicioSpotify {
  private comprobacion: { hechas: number; total: number } | null = null;
  private buscando = new Map<number, Promise<Resultado<Pista>>>();

  constructor(
    readonly cliente: ClienteSpotify,
    private readonly db: () => DatabaseSync,
  ) {}

  get comprobando(): { hechas: number; total: number } | null {
    return this.comprobacion;
  }

  /** Por qué se paró la última comprobación de la lista, si se paró (se enseña en Ajustes). */
  ultimoError: string | null = null;

  // ---------- Pistas guardadas ----------

  /** La pista ya emparejada de una canción, si sigue valiendo (sin red). */
  guardada(c: CancionGuardada): Pista | null {
    const f = this.db().prepare('SELECT * FROM spotify_pistas WHERE cancion_id = ?').get(c.id) as Fila | undefined;
    if (!f || f.huella !== huellaDe(c)) return null;
    return { cancionId: c.id, estado: f.estado, uri: f.uri, titulo: f.titulo, artista: f.artista };
  }

  private guardar(c: CancionGuardada, estado: EstadoPista, cand: Candidato | null): Pista {
    this.db()
      .prepare(
        `INSERT INTO spotify_pistas (cancion_id, huella, estado, uri, titulo, artista, comprobada) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (cancion_id) DO UPDATE SET huella = excluded.huella, estado = excluded.estado, uri = excluded.uri,
         titulo = excluded.titulo, artista = excluded.artista, comprobada = excluded.comprobada`,
      )
      .run(c.id, huellaDe(c), estado, cand?.uri ?? null, cand?.titulo ?? null, cand ? cand.artistas.join(', ') : null, new Date().toISOString());
    return { cancionId: c.id, estado, uri: cand?.uri ?? null, titulo: cand?.titulo ?? null, artista: cand ? cand.artistas.join(', ') : null };
  }

  /**
   * Busca la pista de una canción. Primero mira el enlace de la lista (si es de una pista y coincide), luego
   * busca por título y artista, y si no aparece, sin filtros. Lo que encuentra (o no) queda guardado.
   */
  async emparejar(c: CancionGuardada, forzar = false): Promise<Resultado<Pista>> {
    const ya = forzar ? null : this.guardada(c);
    if (ya) return { ok: true, datos: ya };
    // Si ya se está buscando esta canción (el Control pregunta cada pocos segundos), se espera a esa búsqueda.
    const enCurso = this.buscando.get(c.id);
    if (enCurso) return enCurso;
    const busqueda = this.buscar(c).finally(() => this.buscando.delete(c.id));
    this.buscando.set(c.id, busqueda);
    return busqueda;
  }

  private async buscar(c: CancionGuardada): Promise<Resultado<Pista>> {
    const candidatos: Candidato[] = [];
    const id = idDePista(c.enlace);
    if (id) {
      const r = await this.cliente.pedir('GET', `/tracks/${id}?market=from_token`);
      const cand = r.ok && r.datos ? aCandidato(r.datos) : null;
      if (cand) candidatos.push(cand);
    }
    const primerArtista = c.artista.split(/\s*(?:,|&|\sy\s|\sfeat\.?\s|\sft\.?\s)\s*/i)[0] ?? c.artista;
    for (const consulta of [`track:${c.titulo} artist:${primerArtista}`, `${c.titulo} ${c.artista}`]) {
      const elegida = elegir(c, candidatos);
      if (elegida) return { ok: true, datos: this.guardar(c, 'ok', elegida) };
      const q = new URLSearchParams({ q: consulta, type: 'track', limit: '10', market: 'from_token' });
      const r = await this.cliente.pedir('GET', `/search?${q}`);
      if (!r.ok) return r;
      const items = ((r.datos?.tracks as { items?: unknown[] } | undefined)?.items ?? []) as Record<string, unknown>[];
      for (const t of items) {
        const cand = t ? aCandidato(t) : null;
        if (cand) candidatos.push(cand);
      }
    }
    const elegida = elegir(c, candidatos);
    return { ok: true, datos: this.guardar(c, elegida ? 'ok' : 'no-encontrada', elegida) };
  }

  /** El DJ elige a mano la pista con un enlace: vale aunque el nombre no coincida (lo ha decidido él). */
  async fijarAMano(c: CancionGuardada, enlace: string): Promise<Resultado<Pista>> {
    const id = idDePista(enlace);
    if (!id) return { ok: false, error: 'Pega el enlace de una canción de Spotify (Compartir › Copiar enlace de la canción).' };
    const r = await this.cliente.pedir('GET', `/tracks/${id}`);
    if (!r.ok) return r;
    const cand = r.datos ? aCandidato(r.datos) : null;
    if (!cand) return { ok: false, error: 'Spotify no tiene esa canción.' };
    return { ok: true, datos: this.guardar(c, 'manual', cand) };
  }

  /** Empareja todas las canciones que aún no lo están, de una en una para no saturar a Spotify. */
  async emparejarTodas(canciones: CancionGuardada[], forzar = false): Promise<Resultado<{ encontradas: number; sinEncontrar: number }>> {
    if (this.comprobacion) return { ok: false, error: 'Ya se están comprobando las canciones.' };
    // Sin forzar se miran las que no tienen pista todavía, y también las no encontradas (puede que ahora sí estén).
    const pendientes = forzar ? canciones : canciones.filter((c) => this.guardada(c)?.estado !== 'ok' && this.guardada(c)?.estado !== 'manual');
    this.comprobacion = { hechas: 0, total: pendientes.length };
    this.ultimoError = null;
    try {
      for (const c of pendientes) {
        const r = await this.emparejar(c, forzar || this.guardada(c)?.estado === 'no-encontrada');
        if (!r.ok) {
          this.ultimoError = r.error;
          return r;
        }
        this.comprobacion.hechas++;
      }
    } finally {
      this.comprobacion = null;
    }
    const filas = canciones.map((c) => this.guardada(c));
    return {
      ok: true,
      datos: {
        encontradas: filas.filter((p) => p && p.estado !== 'no-encontrada').length,
        sinEncontrar: filas.filter((p) => p?.estado === 'no-encontrada').length,
      },
    };
  }

  // ---------- Reproducción ----------

  /** El Spotify donde sonará: el que está activo, o si no hay, el del ordenador. */
  private async dispositivo(): Promise<Resultado<string>> {
    const r = await this.cliente.pedir('GET', '/me/player/devices');
    if (!r.ok) return r;
    const lista = ((r.datos?.devices ?? []) as Array<{ id?: string | null; is_active?: boolean; is_restricted?: boolean; type?: string }>).filter(
      (d) => d.id && !d.is_restricted,
    );
    const elegido = lista.find((d) => d.is_active) ?? lista.find((d) => d.type === 'Computer') ?? lista[0];
    return elegido?.id ? { ok: true, datos: elegido.id } : { ok: false, error: 'No hay ningún Spotify abierto: abre la app de Spotify en el Mac.' };
  }

  /** Pone desde el principio la pista de esta canción. Si no tiene pista comprobada, no suena nada. */
  async poner(c: CancionGuardada): Promise<Resultado<Pista>> {
    const p = await this.emparejar(c);
    if (!p.ok) return p;
    if (!p.datos.uri) {
      return { ok: false, error: `«${c.titulo}» no está en Spotify con ese título y artista: elige la pista en Ajustes › Spotify.` };
    }
    const d = await this.dispositivo();
    if (!d.ok) return d;
    const r = await this.cliente.pedir('PUT', `/me/player/play?device_id=${encodeURIComponent(d.datos)}`, { uris: [p.datos.uri], position_ms: 0 });
    return r.ok ? { ok: true, datos: p.datos } : r;
  }

  async pausar(): Promise<Resultado<null>> {
    const r = await this.cliente.pedir('PUT', '/me/player/pause');
    return r.ok ? { ok: true, datos: null } : r;
  }

  /** Sigue con la misma pista donde se quedó (no salta a otra). */
  async reanudar(): Promise<Resultado<null>> {
    const d = await this.dispositivo();
    if (!d.ok) return d;
    const r = await this.cliente.pedir('PUT', `/me/player/play?device_id=${encodeURIComponent(d.datos)}`);
    return r.ok ? { ok: true, datos: null } : r;
  }

  async volumen(porcentaje: number): Promise<Resultado<null>> {
    if (!Number.isInteger(porcentaje) || porcentaje < 0 || porcentaje > 100) return { ok: false, error: 'El volumen va de 0 a 100.' };
    const r = await this.cliente.pedir('PUT', `/me/player/volume?volume_percent=${porcentaje}`);
    return r.ok ? { ok: true, datos: null } : r;
  }

  async reproduccion(): Promise<Resultado<Reproduccion>> {
    const r = await this.cliente.pedir('GET', '/me/player');
    if (!r.ok) return r;
    if (!r.datos) return { ok: true, datos: { sonando: false, uri: null, titulo: null, artista: null, volumen: null, dispositivo: null } };
    const item = (r.datos.item ?? null) as Record<string, unknown> | null;
    const cand = item ? aCandidato(item) : null;
    const disp = (r.datos.device ?? null) as { name?: unknown; volume_percent?: unknown } | null;
    return {
      ok: true,
      datos: {
        sonando: r.datos.is_playing === true,
        uri: cand?.uri ?? null,
        titulo: cand?.titulo ?? null,
        artista: cand ? cand.artistas.join(', ') : null,
        volumen: typeof disp?.volume_percent === 'number' ? disp.volume_percent : null,
        dispositivo: typeof disp?.name === 'string' ? disp.name : null,
      },
    };
  }
}
