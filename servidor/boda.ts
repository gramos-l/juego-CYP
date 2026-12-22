import type { DatabaseSync } from 'node:sqlite';
import { enTransaccion } from './bd';
import { MAX_LARGO_TEXTO, claveDe, limpiarTexto, normalizar } from './catalogo';

/** Lista de canciones para la boda: las que eligen los ganadores y las que apunta el DJ. */

export interface CancionBoda {
  id: number;
  quien: string;
  titulo: string;
  artista: string;
  origen: 'ganador' | 'apuntada';
}

interface Fila {
  id: number;
  quien: string;
  titulo: string;
  artista: string;
  origen: 'ganador' | 'apuntada';
}

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function limpiar(titulo: unknown, artista: unknown): { titulo: string; artista: string } | string {
  if (typeof titulo !== 'string' || typeof artista !== 'string') return 'Escribe el título y el artista.';
  const t = limpiarTexto(titulo);
  const a = limpiarTexto(artista);
  if (t === '' || a === '') return 'Escribe el título y el artista.';
  if ([...t].length > MAX_LARGO_TEXTO || [...a].length > MAX_LARGO_TEXTO) return `Máximo ${MAX_LARGO_TEXTO} caracteres.`;
  if (normalizar(t) === '' || normalizar(a) === '') return 'El título y el artista necesitan letras o cifras.';
  return { titulo: t, artista: a };
}

export class Boda {
  constructor(
    private readonly db: DatabaseSync,
    private readonly partidaId: number,
  ) {}

  listar(): CancionBoda[] {
    return this.db.prepare('SELECT id, quien, titulo, artista, origen FROM boda ORDER BY id').all() as unknown as Fila[];
  }

  /** La canción que ha elegido esa persona en esta partida, si la hay. */
  deJugador(jugadorId: string): CancionBoda | null {
    const f = this.db
      .prepare('SELECT id, quien, titulo, artista, origen FROM boda WHERE partida_id = ? AND jugador_id = ?')
      .get(this.partidaId, jugadorId) as Fila | undefined;
    return f ?? null;
  }

  /**
   * Una persona ganadora propone su canción. Puede cambiarla mientras tanto (una por persona).
   * Si otra persona ya había propuesto esa misma canción, no se duplica.
   */
  proponer(jugadorId: string, quien: string, titulo: unknown, artista: unknown): Resultado<{ cancion: CancionBoda }> {
    const v = limpiar(titulo, artista);
    if (typeof v === 'string') return { ok: false, error: v };
    const clave = claveDe(v.titulo, v.artista);
    return enTransaccion(this.db, () => {
      const propia = this.deJugador(jugadorId);
      const igual = this.db.prepare('SELECT id FROM boda WHERE clave = ?').get(clave) as { id: number } | undefined;
      if (igual && igual.id !== propia?.id) return { ok: false as const, error: 'Esa canción ya está en la lista de la boda.' };
      if (propia) {
        this.db.prepare('UPDATE boda SET titulo = ?, artista = ?, clave = ? WHERE id = ?').run(v.titulo, v.artista, clave, propia.id);
        return { ok: true as const, cancion: { ...propia, titulo: v.titulo, artista: v.artista } };
      }
      const r = this.db
        .prepare('INSERT INTO boda (partida_id, jugador_id, quien, titulo, artista, origen, clave, creada) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(this.partidaId, jugadorId, quien, v.titulo, v.artista, 'ganador', clave, new Date().toISOString());
      return { ok: true as const, cancion: { id: Number(r.lastInsertRowid), quien, titulo: v.titulo, artista: v.artista, origen: 'ganador' as const } };
    });
  }

  /** El DJ apunta una canción durante la partida («Apuntar para la boda»). */
  apuntar(titulo: unknown, artista: unknown): Resultado<{ cancion: CancionBoda }> {
    const v = limpiar(titulo, artista);
    if (typeof v === 'string') return { ok: false, error: v };
    const clave = claveDe(v.titulo, v.artista);
    if (this.db.prepare('SELECT id FROM boda WHERE clave = ?').get(clave)) {
      return { ok: false, error: 'Esa canción ya está en la lista de la boda.' };
    }
    const r = this.db
      .prepare('INSERT INTO boda (partida_id, jugador_id, quien, titulo, artista, origen, clave, creada) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)')
      .run(this.partidaId, 'DJ', v.titulo, v.artista, 'apuntada', clave, new Date().toISOString());
    return { ok: true, cancion: { id: Number(r.lastInsertRowid), quien: 'DJ', titulo: v.titulo, artista: v.artista, origen: 'apuntada' } };
  }

  borrar(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM boda WHERE id = ?').run(id).changes) > 0;
  }

  /** Texto para copiar y pegar: «Título - Artista», una por línea. */
  exportarTexto(): string {
    return this.listar().map((c) => `${c.titulo} - ${c.artista}`).join('\n') + (this.contar() ? '\n' : '');
  }

  /** CSV con título, artista y quién la eligió. Las celdas que empiezan por = + - @ se protegen. */
  exportarCsv(): string {
    const celda = (t: string) => {
      const seguro = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
      return /[;"\r\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
    };
    const lineas = this.listar().map((c) => [celda(c.titulo), celda(c.artista), celda(c.quien)].join('; '));
    return ['título; artista; elegida por', ...lineas].join('\n') + '\n';
  }

  contar(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM boda').get() as { n: number }).n;
  }
}
