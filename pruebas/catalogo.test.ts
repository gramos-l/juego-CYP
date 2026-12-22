import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  claveDe,
  clasificar,
  dividirLinea,
  enlaceSpotify,
  enlaceValido,
  exportarCsv,
  exportarTexto,
  leerTexto,
  normalizar,
} from '../servidor/catalogo';

const ENLACE = 'https://open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR';

describe('normalizar y duplicados', () => {
  it('ignora mayúsculas, tildes y signos', () => {
    expect(normalizar('¡Déjame!')).toBe('dejame');
    expect(normalizar('  Hung   Up ')).toBe('hungup');
    expect(normalizar("(I've Had) The Time of My Life")).toBe('ivehadthetimeofmylife');
    expect(normalizar('Mecano')).toBe(normalizar('MECANO'));
  });
  it('conserva letras no latinas y cifras', () => {
    expect(normalizar('APT.')).toBe('apt');
    expect(normalizar('19 días y 500 noches')).toBe('19diasy500noches');
    expect(normalizar('Ñandú')).toBe('nandu');
    expect(normalizar('愛してる')).toBe('愛してる');
  });
  it('la clave distingue el mismo título de distintos artistas', () => {
    expect(claveDe('Bailando', 'Alaska y los Pegamoides')).not.toBe(claveDe('Bailando', 'Enrique Iglesias'));
    expect(claveDe('Hung Up', 'Madonna')).toBe(claveDe('hung up!', 'MADONNA'));
  });
  it('clasifica repetidas con el catálogo y dentro de la propia entrada', () => {
    const existentes = new Set([claveDe('Hung Up', 'Madonna')]);
    const filas = [
      { titulo: 'hung up', artista: 'madonna' },
      { titulo: 'Wannabe', artista: 'Spice Girls' },
      { titulo: 'WANNABE', artista: 'spice girls' },
    ];
    const r = clasificar(filas, existentes);
    expect(r.nuevas).toEqual([filas[1]]);
    expect(r.duplicadas.map((d) => d.motivo)).toEqual(['ya-existe', 'repetida-en-la-entrada']);
  });
});

describe('dividirLinea', () => {
  it('divide por punto y coma', () => {
    expect(dividirLinea('a; b; 1999; c')).toEqual(['a', ' b', ' 1999', ' c']);
  });
  it('respeta comillas, punto y coma dentro y comillas dobles', () => {
    expect(dividirLinea('"Uno; dos"; "Dijo ""hola"""; 2000')).toEqual(['Uno; dos', 'Dijo "hola"', ' 2000']);
  });
  it('detecta comillas sin cerrar', () => {
    expect(dividirLinea('"abierta; b; 2000')).toBeNull();
  });
});

describe('leerTexto', () => {
  it('lee líneas con y sin enlace', () => {
    const r = leerTexto(`Hung Up; Madonna; 2005\nThriller; Michael Jackson; 1982; ${ENLACE}`);
    expect(r.errores).toEqual([]);
    expect(r.filas).toEqual([
      { linea: 1, titulo: 'Hung Up', artista: 'Madonna', anio: 2005, enlace: null },
      { linea: 2, titulo: 'Thriller', artista: 'Michael Jackson', anio: 1982, enlace: ENLACE },
    ]);
  });
  it('salta la cabecera, las líneas vacías, el BOM y los saltos de línea de Windows', () => {
    const r = leerTexto('\uFEFFtítulo; artista; año; enlace\r\n\r\nA; B; 2000\r\n   \r\nC; D; 2001\r\n');
    expect(r.filas.map((f) => [f.titulo, f.linea])).toEqual([['A', 3], ['C', 5]]);
    expect(r.errores).toEqual([]);
  });
  it('una canción cuyo título es «Título» no se confunde con la cabecera', () => {
    expect(leerTexto('Título; Alguien; 2000').filas).toHaveLength(1);
  });
  it('da el error exacto de cada línea mala sin perder las buenas', () => {
    const r = leerTexto(
      ['Bien; Uno; 1990', 'Sin año; Dos', 'Año raro; Tres; mil', 'Año fuera; Cuatro; 1850', ' ; Cinco; 2000', 'Seis; ; 2000', 'Siete; Ocho; 2000; http://malo.com', 'a; b; 1; 2; 3'].join('\n'),
    );
    expect(r.filas.map((f) => f.titulo)).toEqual(['Bien']);
    expect(r.errores.map((e) => e.linea)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(r.errores[0]!.error).toMatch(/Faltan campos/);
    expect(r.errores[1]!.error).toMatch(/mil/);
    expect(r.errores[2]!.error).toMatch(/1850/);
    expect(r.errores[3]!.error).toMatch(/título/);
    expect(r.errores[4]!.error).toMatch(/artista/);
    expect(r.errores[5]!.error).toMatch(/Spotify/);
    expect(r.errores[6]!.error).toMatch(/demasiados/);
  });
  it('acepta títulos con punto y coma entre comillas', () => {
    expect(leerTexto('"Uno; dos"; Alguien; 2000').filas[0]!.titulo).toBe('Uno; dos');
  });
  it('rechaza títulos solo de símbolos y textos demasiado largos', () => {
    expect(leerTexto('!!!; Artista; 2000').errores).toHaveLength(1);
    expect(leerTexto(`${'x'.repeat(151)}; Artista; 2000`).errores).toHaveLength(1);
    expect(leerTexto(`${'x'.repeat(150)}; Artista; 2000`).errores).toHaveLength(0);
  });
  it('quita caracteres de control y deja el HTML como texto', () => {
    const r = leerTexto('A\u0000B\u202e; <b>x</b>; 2000');
    expect(r.filas[0]).toMatchObject({ titulo: 'A B', artista: '<b>x</b>' });
  });
  it('devuelve vacío con texto vacío', () => {
    expect(leerTexto('')).toEqual({ filas: [], errores: [] });
  });
});

describe('enlaces', () => {
  it('solo acepta Spotify por https', () => {
    expect(enlaceValido(ENLACE)).toBe(true);
    expect(enlaceValido(`${ENLACE}?si=abc123`)).toBe(true);
    expect(enlaceValido('https://open.spotify.com/intl-es/track/1KPuohcXPmJYQfdyg9zKmR')).toBe(true);
  });
  it('rechaza esquemas peligrosos y dominios parecidos', () => {
    for (const e of [
      'javascript:alert(1)', 'data:text/html,<script>', 'http://open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR',
      'https://open.spotify.com.evil.com/track/1KPuohcXPmJYQfdyg9zKmR', 'https://evil.com/open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR',
      'https://open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR"onmouseover="x', 'https://open.spotify.com/track/x', '',
    ]) {
      expect(enlaceValido(e), e).toBe(false);
    }
  });
  it('sin enlace directo se abre una búsqueda con el texto codificado', () => {
    expect(enlaceSpotify({ titulo: 'Hung Up', artista: 'Madonna', enlace: null })).toBe('https://open.spotify.com/search/Hung%20Up%20Madonna');
    expect(enlaceSpotify({ titulo: 'A&B/C?', artista: 'ñ', enlace: null })).toBe('https://open.spotify.com/search/A%26B%2FC%3F%20%C3%B1');
  });
  it('con enlace directo válido se usa; si no es válido se busca', () => {
    expect(enlaceSpotify({ titulo: 'x', artista: 'y', enlace: ENLACE })).toBe(ENLACE);
    expect(enlaceSpotify({ titulo: 'x', artista: 'y', enlace: 'javascript:alert(1)' })).toContain('/search/');
  });
});

describe('exportar', () => {
  const muestra = [
    { titulo: 'Uno; dos', artista: 'Dijo "hola"', anio: 2000, enlace: ENLACE },
    { titulo: 'Simple', artista: 'Alguien', anio: 1999, enlace: null },
  ];
  it('el CSV exportado se vuelve a leer idéntico', () => {
    const r = leerTexto(exportarCsv(muestra));
    expect(r.errores).toEqual([]);
    expect(r.filas.map(({ linea: _l, ...resto }) => resto)).toEqual(muestra);
  });
  it('protege las celdas que una hoja de cálculo ejecutaría como fórmula, y se deshace al importar', () => {
    const peligrosa = [{ titulo: '=HYPERLINK("http://evil.com")', artista: '+cmd', anio: 2000, enlace: null }];
    const csv = exportarCsv(peligrosa);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'+cmd");
    expect(leerTexto(csv).filas[0]).toMatchObject({ titulo: '=HYPERLINK("http://evil.com")', artista: '+cmd' });
  });
  it('el texto sale como «Título - Artista (año)»', () => {
    expect(exportarTexto(muestra)).toBe('Uno; dos - Dijo "hola" (2000)\nSimple - Alguien (1999)\n');
  });
});

describe('la lista inicial (canciones.csv)', () => {
  const lectura = leerTexto(readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8'));
  it('trae 206 canciones válidas, de 1980 a 2025, sin errores', () => {
    expect(lectura.errores).toEqual([]);
    expect(lectura.filas).toHaveLength(206);
    const anios = lectura.filas.map((f) => f.anio);
    expect(Math.min(...anios)).toBe(1980);
    expect(Math.max(...anios)).toBe(2025);
  });
  it('no tiene canciones duplicadas', () => {
    const r = clasificar(lectura.filas, new Set());
    expect(r.duplicadas.map((d) => `${d.fila.titulo} / ${d.fila.artista}`)).toEqual([]);
  });
  it('tiene 40 enlaces directos, todos válidos', () => {
    const con = lectura.filas.filter((f) => f.enlace !== null);
    expect(con).toHaveLength(40);
  });
  it('al exportar y volver a leer no cambia nada', () => {
    const otra = leerTexto(exportarCsv(lectura.filas));
    expect(otra.errores).toEqual([]);
    expect(otra.filas.map(({ linea: _l, ...r }) => r)).toEqual(lectura.filas.map(({ linea: _l, ...r }) => r));
  });
});
