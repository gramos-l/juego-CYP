/*
 * Lógica pura del catálogo de canciones: leer texto/CSV, validar, detectar duplicados,
 * exportar y construir el enlace a Spotify. Sin base de datos ni red.
 */

export interface CancionNueva {
  titulo: string;
  artista: string;
  anio: number;
  enlace: string | null;
}

export interface ErrorLinea {
  /** Número de línea en el texto original, empezando en 1. */
  linea: number;
  texto: string;
  error: string;
}

export const ANIO_MINIMO = 1900;
export const ANIO_MAXIMO = 2100;
export const MAX_LARGO_TEXTO = 150;

/** Solo se aceptan enlaces de Spotify por HTTPS (nunca `javascript:` ni otros dominios). */
const ENLACE_SPOTIFY = /^https:\/\/open\.spotify\.com\/(intl-[a-z]{2}\/)?(track|album|playlist)\/[A-Za-z0-9]{10,40}(\?[A-Za-z0-9=&_%.-]*)?$/;

export function enlaceValido(enlace: string): boolean {
  return enlace.length <= 200 && ENLACE_SPOTIFY.test(enlace);
}

/** Quita caracteres de control, junta espacios y recorta. */
export function limpiarTexto(texto: string): string {
  return texto
    .normalize('NFC')
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Minúsculas, sin tildes ni signos: "¡Hung Up!" y "hung up" son lo mismo. */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Clave para detectar duplicados: título y artista normalizados. */
export function claveDe(titulo: string, artista: string): string {
  return `${normalizar(titulo)}|${normalizar(artista)}`;
}

/** Divide una línea por `;` respetando comillas dobles (`""` es una comilla). */
export function dividirLinea(linea: string): string[] | null {
  const campos: string[] = [];
  let actual = '';
  let entreComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i] as string;
    if (entreComillas) {
      if (c === '"' && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else if (c === '"') {
        entreComillas = false;
      } else {
        actual += c;
      }
    } else if (c === '"' && actual.trim() === '') {
      entreComillas = true;
      actual = '';
    } else if (c === ';') {
      campos.push(actual);
      actual = '';
    } else {
      actual += c;
    }
  }
  if (entreComillas) return null; // comillas sin cerrar
  campos.push(actual);
  return campos;
}

/** Deshace la protección contra fórmulas de hojas de cálculo que añade la exportación. */
function quitarProteccion(texto: string): string {
  return /^'[=+\-@]/.test(texto) ? texto.slice(1) : texto;
}

export interface Lectura {
  filas: Array<CancionNueva & { linea: number }>;
  errores: ErrorLinea[];
}

/** Convierte texto pegado o un CSV en canciones, con el error exacto de cada línea mala. */
export function leerTexto(texto: string): Lectura {
  const filas: Lectura['filas'] = [];
  const errores: ErrorLinea[] = [];
  const lineas = texto.replace(/^\uFEFF/, '').split(/\r?\n/);
  let primera = true;

  lineas.forEach((original, indice) => {
    const numero = indice + 1;
    if (original.trim() === '') return;
    const esPrimera = primera;
    primera = false;
    const fallo = (error: string) => errores.push({ linea: numero, texto: original.slice(0, 200), error });

    const campos = dividirLinea(original);
    if (campos === null) return fallo('Hay unas comillas sin cerrar.');
    if (esPrimera && /^t[ií]tulo$/i.test(campos[0]?.trim() ?? '') && /^(a[nñ]o|year)$/i.test(campos[2]?.trim() ?? '')) return; // cabecera

    if (campos.length < 3) return fallo('Faltan campos: se espera «título; artista; año; enlace».');
    if (campos.length > 4) return fallo('Hay demasiados «;». Si el título lleva un «;», ponlo entre comillas.');

    const titulo = limpiarTexto(quitarProteccion((campos[0] as string).trim()));
    const artista = limpiarTexto(quitarProteccion((campos[1] as string).trim()));
    const textoAnio = (campos[2] as string).trim();
    const enlaceBruto = (campos[3] ?? '').trim();

    if (titulo === '') return fallo('El título está vacío.');
    if (artista === '') return fallo('El artista está vacío.');
    if ([...titulo].length > MAX_LARGO_TEXTO || [...artista].length > MAX_LARGO_TEXTO) {
      return fallo(`El título y el artista pueden tener como máximo ${MAX_LARGO_TEXTO} caracteres.`);
    }
    if (normalizar(titulo) === '' || normalizar(artista) === '') return fallo('El título y el artista necesitan letras o cifras.');
    if (!/^\d{4}$/.test(textoAnio)) return fallo(`El año «${textoAnio}» no es válido: debe tener 4 cifras.`);
    const anio = Number(textoAnio);
    if (anio < ANIO_MINIMO || anio > ANIO_MAXIMO) return fallo(`El año ${anio} está fuera de ${ANIO_MINIMO}-${ANIO_MAXIMO}.`);
    if (enlaceBruto !== '' && !enlaceValido(enlaceBruto)) {
      return fallo('El enlace debe ser de Spotify (https://open.spotify.com/track/…).');
    }
    filas.push({ linea: numero, titulo, artista, anio, enlace: enlaceBruto === '' ? null : enlaceBruto });
  });
  return { filas, errores };
}

export interface Clasificacion<T> {
  nuevas: T[];
  duplicadas: Array<{ fila: T; motivo: 'ya-existe' | 'repetida-en-la-entrada' }>;
}

/** Separa las canciones nuevas de las repetidas (con el catálogo o dentro de la propia entrada). */
export function clasificar<T extends { titulo: string; artista: string }>(
  filas: readonly T[],
  clavesExistentes: ReadonlySet<string>,
): Clasificacion<T> {
  const vistas = new Set<string>();
  const resultado: Clasificacion<T> = { nuevas: [], duplicadas: [] };
  for (const fila of filas) {
    const clave = claveDe(fila.titulo, fila.artista);
    if (clavesExistentes.has(clave)) resultado.duplicadas.push({ fila, motivo: 'ya-existe' });
    else if (vistas.has(clave)) resultado.duplicadas.push({ fila, motivo: 'repetida-en-la-entrada' });
    else {
      vistas.add(clave);
      resultado.nuevas.push(fila);
    }
  }
  return resultado;
}

// ---------- Exportar ----------

/** Una celda que empieza por = + - @ se podría ejecutar como fórmula al abrirla en una hoja de cálculo. */
function protegerCelda(texto: string): string {
  return /^[=+\-@\t\r]/.test(texto) ? `'${texto}` : texto;
}

function celdaCsv(texto: string): string {
  const seguro = protegerCelda(texto);
  return /[;"\r\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

export function exportarCsv(canciones: ReadonlyArray<Pick<CancionNueva, 'titulo' | 'artista' | 'anio' | 'enlace'>>): string {
  const lineas = canciones.map((c) => [celdaCsv(c.titulo), celdaCsv(c.artista), String(c.anio), c.enlace ?? ''].join('; ').replace(/; $/, ''));
  return ['título; artista; año; enlace', ...lineas].join('\n') + '\n';
}

export function exportarTexto(canciones: ReadonlyArray<Pick<CancionNueva, 'titulo' | 'artista' | 'anio'>>): string {
  return canciones.map((c) => `${c.titulo} - ${c.artista} (${c.anio})`).join('\n') + '\n';
}

// ---------- Spotify ----------

/**
 * Enlace que se abre en la app de Spotify del Mac. Si la canción no tiene enlace directo
 * (o no es válido) se abre una búsqueda con título y artista.
 */
export function enlaceSpotify(c: { titulo: string; artista: string; enlace: string | null }): string {
  if (c.enlace !== null && enlaceValido(c.enlace)) return c.enlace;
  return `https://open.spotify.com/search/${encodeURIComponent(`${c.titulo} ${c.artista}`)}`;
}
