# La ruleta de Carmencita y Pepe

Juego musical por equipos para la boda de Carmencita y Pepe. Se ejecuta
entero en un MacBook: el Mac hace de servidor y los invitados juegan desde
el movil escaneando un QR, por la wifi de casa. Sin nube ni cuentas.

> Estado: **en desarrollo**. Fase 1 hecha: las reglas del juego (`juego/`)
> como funciones puras con sus pruebas. Aun no hay servidor ni interfaz.

## Comandos

- `npm test`: ejecuta las pruebas de las reglas (Vitest)
- `npm run tipos`: comprueba los tipos (TypeScript estricto)

## Como funciona

Tres vistas sincronizadas en tiempo real:

| Vista | Donde | Que muestra |
|---|---|---|
| Control | Pantalla del MacBook | Cancion oculta, musica, cronometro, validacion, puntos y ajustes |
| Pantalla | Tele (HDMI o AirPlay) | QR, ruleta, turno, fotos, pregunta, tiempo, marcador y solucion |
| Jugador | Movil de cada invitado | Equipo, turno, botones para girar y responder, tiempo y marcador |

El servidor es la unica fuente de verdad: los moviles envian acciones, nunca
puntos. Pantalla y Jugador no reciben titulo, artista ni ano hasta que se
revela la solucion.

## Tecnologia prevista

- TypeScript estricto en todo el proyecto
- React y Vite para la interfaz
- Node.js LTS y Fastify para el servidor local
- WebSocket para sincronizar ventanas y moviles
- SQLite en un unico archivo
- Vitest para las reglas y Playwright para la partida completa

## Datos

Se guardan fuera del repositorio, en `~/Library/Application Support/La Ruleta/`:
base de datos, fotos de los invitados, musica propia, copias de seguridad y
registros. Nada de eso se versiona.

## Material de referencia

El prompt original (`prompt-la-ruleta-macbook.md`) y el prototipo en una
pagina (`La ruleta de Carmencita y Pepe.html`) estan en el directorio de
trabajo pero **no se versionan**: ver `.gitignore`.
