/**
 * Decide qué pista de Spotify es una canción de la lista. Funciones puras: sin red ni base de datos.
 *
 * La regla es estricta a propósito: el título y al menos un artista tienen que coincidir. Si no hay ninguna
 * pista que cumpla las dos cosas, la canción queda «no encontrada» y no se pone nada: es preferible que el DJ
 * pegue el enlace correcto a que suene una canción distinta de la que enseña el Control.
 */

export interface Candidato {
  uri: string;
  titulo: string;
  artistas: string[];
}

/** Lo que se busca: una canción de la lista. */
export interface Buscada {
  titulo: string;
  artista: string;
}

/** Minúsculas, sin tildes y solo letras y números: «¡Qué Calor!» y «que calor» son lo mismo. */
export function plano(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * El título sin lo que Spotify añade a las versiones: «Thriller - 2003 Remaster», «Despacito (feat. Daddy Yankee)»
 * o «Bailando [Spanish Version]» se quedan en «thriller», «despacito» y «bailando».
 */
export function tituloBase(titulo: string): string {
  return plano(
    titulo
      .replace(/\s*[([][^)\]]*[)\]]/g, '')
      .replace(/(\d)\/\d+$/, '$1') // «Vol. 52/66» → «Vol. 52»
      .replace(/\s+-\s+.*$/, '')
      .replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, ''),
  );
}

/** «The Black Eyed Peas» y «Black Eyed Peas» son el mismo grupo: el artículo inicial no cuenta. */
const sinArticulo = (nombre: string) => nombre.replace(/^\s*(the|los|las|el|la)\s+/i, '');

/**
 * «J Balvin y Willy William» → los dos por separado, y también el nombre entero («Kool & The Gang»).
 * Cada nombre va sin artículo inicial y sin un número suelto al final («Juan Luis Guerra 4.40»).
 */
export function artistasDe(artista: string): string[] {
  const partes = [artista, ...artista.split(/\s*(?:,|&|\+|\/|\s(?:y|e|and|feat\.?|ft\.?|featuring|con|with|x|vs\.?)\s)\s*/i)];
  const nombres = partes.flatMap((p) => {
    const base = sinArticulo(p);
    return [plano(p), plano(base), plano(base.replace(/\s+[\d.]+$/, ''))];
  });
  return [...new Set(nombres.filter((p) => p.length > 0))];
}

/** Versiones que no son la canción original salvo que el título de la lista lo pida. */
// Sin \b: en JavaScript \b no trata la «ó» como letra y «versión» no casaría.
const VERSIONES = /(?<![\p{L}\p{N}])(live|en vivo|en directo|directo|karaoke|instrumental|cover|tribute|tributo|remix|mix|acoustic|ac[uú]stic[oa]|edit|sped up|slowed|versi[oó]n)(?![\p{L}\p{N}])/iu;

/** ¿Es esta pista la canción buscada? Mismo título (sin añadidos) y al menos un artista en común. */
export function coincide(buscada: Buscada, candidato: Candidato): boolean {
  const titulo = tituloBase(buscada.titulo);
  if (titulo.length === 0 || tituloBase(candidato.titulo) !== titulo) return false;
  const deLaLista = artistasDe(buscada.artista);
  const deSpotify = candidato.artistas.flatMap(artistasDe);
  return deLaLista.some((a) => deSpotify.includes(a));
}

/**
 * La mejor pista entre las que coinciden: primero la original (sin «live», «remix»…, salvo que la lista
 * lo diga), luego la que tiene el título exacto, y si empatan, la que Spotify puso antes.
 */
export function elegir(buscada: Buscada, candidatos: readonly Candidato[]): Candidato | null {
  const pideVersion = VERSIONES.test(buscada.titulo);
  let mejor: { c: Candidato; nota: number } | null = null;
  candidatos.forEach((c, posicion) => {
    if (!coincide(buscada, c)) return;
    let nota = -posicion;
    if (!pideVersion && VERSIONES.test(c.titulo)) nota -= 1000;
    if (plano(c.titulo) === plano(buscada.titulo)) nota += 100;
    if (artistasDe(c.artistas[0] ?? '').some((a) => artistasDe(buscada.artista).includes(a))) nota += 50;
    if (!mejor || nota > mejor.nota) mejor = { c, nota };
  });
  return (mejor as { c: Candidato } | null)?.c ?? null;
}

/** El id de pista de un enlace «https://open.spotify.com/track/ID» o de una URI «spotify:track:ID». */
export function idDePista(enlace: string | null | undefined): string | null {
  if (!enlace) return null;
  const m = /^(?:https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?track\/|spotify:track:)([A-Za-z0-9]{22})(?:[?#].*)?$/.exec(enlace.trim());
  return m?.[1] ?? null;
}
