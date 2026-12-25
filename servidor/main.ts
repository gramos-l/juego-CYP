import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Aplicacion } from './aplicacion';
import { iniciarServidores } from './app';
import { carpetaDatos } from './bd';

// Este archivo se empaqueta en dist/servidor/main.js; el proyecto está dos carpetas más arriba.
const raizProyecto = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

async function main(): Promise<void> {
  const sinNavegador = process.argv.includes('--sin-navegador');
  const datos = process.env.RULETA_DATOS ?? carpetaDatos();

  const aplicacion = Aplicacion.abrir(datos, { csvInicial: readFileSync(join(raizProyecto, 'canciones.csv'), 'utf8') });
  let cerrando = false;
  let reposo: ChildProcess | null = null;

  const salir = async (codigo = 0): Promise<void> => {
    if (cerrando) return;
    cerrando = true;
    console.log('Cerrando La Ruleta…');
    try {
      await servidores.cerrar(); // primero el puerto de los móviles
      aplicacion.cerrar();
    } finally {
      reposo?.kill();
      process.exit(codigo);
    }
  };

  const servidores = await iniciarServidores({
    aplicacion,
    estaticos: {
      control: join(raizProyecto, 'dist', 'control'),
      jugador: join(raizProyecto, 'dist', 'jugador'),
      pantalla: join(raizProyecto, 'dist', 'pantalla'),
    },
    puertoControl: Number(process.env.RULETA_PUERTO_CONTROL ?? 4100),
    puertoJugadores: Number(process.env.RULETA_PUERTO_JUGADORES ?? 4000),
    alSalir: () => void salir(0),
    spotifyAutomatico: true,
  });

  // Mientras se juega, el Mac no se duerme. `-w` hace que caffeinate termine solo si este proceso muere.
  if (process.platform === 'darwin') {
    reposo = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    reposo.on('error', () => {});
  }

  const urlControl = `http://127.0.0.1:${servidores.puertoControl}/`;
  console.log(`La Ruleta lista. Control: ${urlControl}`);
  console.log(`Los móviles entran por el puerto ${servidores.puertoJugadores} (escanea el QR de la pantalla).`);
  if (!sinNavegador && process.platform === 'darwin') spawn('open', [urlControl], { stdio: 'ignore' }).on('error', () => {});

  for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(senal, () => void salir(0));
}

main().catch((error) => {
  console.error('No se pudo arrancar La Ruleta:', error instanceof Error ? error.message : error);
  process.exit(1);
});
