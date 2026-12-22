/*
 * Limpieza de fotos sin librerías externas.
 *
 * El móvil ya reduce la foto a 512 px y la guarda como JPEG (eso borra los metadatos), pero el servidor
 * no se fía de lo que llega: lee la estructura del JPEG, comprueba tipo y tamaño reales y reescribe el
 * archivo solo con los segmentos necesarios para dibujar la imagen. Se descartan EXIF (con su
 * geolocalización), comentarios, miniaturas y cualquier otro segmento de aplicación.
 */

export const MAX_BYTES_FOTO = 2 * 1024 * 1024;
export const MAX_LADO_FOTO = 1024;

export type ResultadoImagen = { ok: true; datos: Buffer; ancho: number; alto: number } | { ok: false; error: string };

const MALA: ResultadoImagen = { ok: false, error: 'La foto no es un JPEG válido.' };

const esSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
/** Marcadores sin datos: SOI, EOI, TEM y reinicios. */
const sinLongitud = (m: number) => m === 0xd8 || m === 0xd9 || m === 0x01 || (m >= 0xd0 && m <= 0xd7);

export function limpiarJpeg(entrada: unknown): ResultadoImagen {
  if (!Buffer.isBuffer(entrada) || entrada.length < 4 || entrada.length > MAX_BYTES_FOTO) {
    return Buffer.isBuffer(entrada) && entrada.length > MAX_BYTES_FOTO ? { ok: false, error: 'La foto es demasiado grande.' } : MALA;
  }
  const b = entrada;
  if (b[0] !== 0xff || b[1] !== 0xd8) return MALA;

  const trozos: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let ancho = 0;
  let alto = 0;
  let escaneos = 0;
  let i = 2;

  while (i < b.length) {
    if (b[i] !== 0xff) return MALA;
    while (b[i] === 0xff) i++; // relleno opcional
    const marcador = b[i];
    if (marcador === undefined) return MALA;
    i++;
    if (marcador === 0xd9) {
      trozos.push(Buffer.from([0xff, 0xd9]));
      if (escaneos === 0 || ancho === 0) return MALA;
      return comprobarLados(Buffer.concat(trozos), ancho, alto);
    }
    if (sinLongitud(marcador)) continue;

    if (i + 2 > b.length) return MALA;
    const largo = b.readUInt16BE(i);
    if (largo < 2 || i + largo > b.length) return MALA;
    const cuerpo = b.subarray(i, i + largo);
    const conservar = marcador === 0xdb || marcador === 0xc4 || marcador === 0xdd || esSof(marcador) || marcador === 0xda;

    if (esSof(marcador)) {
      if (marcador >= 0xc3 && marcador !== 0xc0 && marcador !== 0xc1 && marcador !== 0xc2) return { ok: false, error: 'Ese tipo de JPEG no se admite.' };
      if (cuerpo.length < 8) return MALA;
      alto = cuerpo.readUInt16BE(3);
      ancho = cuerpo.readUInt16BE(5);
      const componentes = cuerpo[7];
      if (componentes !== 1 && componentes !== 3) return { ok: false, error: 'Ese tipo de JPEG no se admite.' };
    }
    if (conservar) trozos.push(Buffer.from([0xff, marcador]), cuerpo);
    i += largo;

    if (marcador === 0xda) {
      escaneos++;
      if (ancho === 0) return MALA; // un escaneo antes de la cabecera
      // Datos comprimidos hasta el siguiente marcador real (FF 00 y los reinicios FF D0-D7 son datos).
      const inicio = i;
      while (i < b.length) {
        if (b[i] === 0xff) {
          const siguiente = b[i + 1];
          if (siguiente === undefined) return MALA;
          if (siguiente !== 0x00 && !(siguiente >= 0xd0 && siguiente <= 0xd7) && siguiente !== 0xff) break;
          i += siguiente === 0xff ? 1 : 2;
        } else i++;
      }
      trozos.push(b.subarray(inicio, i));
    }
  }
  return MALA; // terminó sin marcador de fin
}

function comprobarLados(datos: Buffer, ancho: number, alto: number): ResultadoImagen {
  if (ancho < 1 || alto < 1 || ancho > MAX_LADO_FOTO || alto > MAX_LADO_FOTO) {
    return { ok: false, error: `La foto debe medir como mucho ${MAX_LADO_FOTO} px por lado.` };
  }
  return { ok: true, datos, ancho, alto };
}
