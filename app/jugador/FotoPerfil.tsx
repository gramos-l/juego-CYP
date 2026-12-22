import { useRef, useState } from 'react';

const LADO = 512;
const MAX_ORIGINAL = 20 * 1024 * 1024;

/** Reduce la imagen a LADO px y la convierte en JPEG. Al volver a dibujarla se pierden EXIF y geolocalización. */
async function reducir(archivo: File): Promise<Blob> {
  const imagen = await createImageBitmap(archivo); // aplica la orientación de la cámara
  const escala = Math.min(1, LADO / Math.max(imagen.width, imagen.height));
  const lienzo = document.createElement('canvas');
  lienzo.width = Math.max(1, Math.round(imagen.width * escala));
  lienzo.height = Math.max(1, Math.round(imagen.height * escala));
  const ctx = lienzo.getContext('2d');
  if (!ctx) throw new Error('sin-lienzo');
  ctx.fillStyle = '#fff'; // los PNG transparentes no se quedan negros
  ctx.fillRect(0, 0, lienzo.width, lienzo.height);
  ctx.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
  imagen.close();
  return new Promise((resolver, rechazar) => lienzo.toBlob((b) => (b ? resolver(b) : rechazar(new Error('sin-blob'))), 'image/jpeg', 0.85));
}

export function FotoPerfil({ id, codigo, fotoUrl }: { id: string; codigo: string; fotoUrl: string | null | undefined }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cabeceras = { 'x-jugador': id, 'x-codigo': codigo };

  const elegida = async (archivo: File | undefined) => {
    if (!archivo) return;
    setMensaje(null);
    if (archivo.size > MAX_ORIGINAL) return setMensaje('La foto pesa más de 20 MB. Elige otra.');
    setOcupado(true);
    try {
      const jpeg = await reducir(archivo);
      const r = await fetch('/api/foto', { method: 'POST', headers: { ...cabeceras, 'content-type': 'image/jpeg' }, body: jpeg });
      const j = (await r.json()) as { ok: boolean; error?: string };
      setMensaje(j.ok ? '¡Foto guardada!' : (j.error ?? 'No se pudo guardar.'));
    } catch {
      setMensaje('Este móvil no puede leer esa foto. Prueba con una en JPG o PNG.');
    } finally {
      setOcupado(false);
      if (entrada.current) entrada.current.value = '';
    }
  };

  const quitar = async () => {
    setOcupado(true);
    await fetch('/api/foto/borrar', { method: 'POST', headers: { ...cabeceras, 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined);
    setOcupado(false);
    setMensaje('Foto quitada.');
  };

  return (
    <div style={{ display: 'grid', gap: 8, justifyItems: 'center' }}>
      {fotoUrl && <img src={fotoUrl} alt="Tu foto" width={96} height={96} style={{ borderRadius: '50%', objectFit: 'cover', border: '3px solid #fff' }} />}
      <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void elegida(e.target.files?.[0])} />
      <button className="sec" disabled={ocupado} onClick={() => entrada.current?.click()}>{fotoUrl ? 'Cambiar mi foto' : 'Añadir mi foto (opcional)'}</button>
      {fotoUrl && <button className="sec peque" disabled={ocupado} onClick={() => void quitar()}>Quitar mi foto</button>}
      <p className="nota" style={{ margin: 0 }}>Tu foto se verá en la pantalla de la tele y en los móviles de los demás. Se reduce y se le quitan los datos ocultos (como la ubicación).</p>
      {mensaje && <p role="status" style={{ margin: 0, fontWeight: 800 }}>{mensaje}</p>}
    </div>
  );
}
