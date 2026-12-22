# La ruleta de Carmencita y Pepe

Juego musical por equipos para la boda de Carmencita y Pepe. Se ejecuta
entero en un MacBook: el Mac hace de servidor y los invitados juegan desde
el movil escaneando un QR, por la wifi de casa. Sin nube ni cuentas.

> Estado: **se puede jugar una partida entera**. Falta el arranque con doble clic
> (`La Ruleta.command`), el informe de años de las canciones y el ensayo con tele y móviles reales.

## Arrancar

Hace falta Node 22.13 o posterior.

```bash
npm install
npm run build
npm start
```

Se abre Control en `http://127.0.0.1:4100/`. Desde ahí, «Abrir Pantalla» abre la ventana de la tele.
Si macOS pregunta si Node puede aceptar conexiones entrantes, hay que permitirlo para que entren los móviles.

## Jugadores

1. En Control, pestaña **Jugadores**, el DJ pega la lista de nombres (uno por línea o separados por comas).
2. Cada invitado escanea el QR y elige quién es, como en Tricount. No puede inventarse un nombre ni coger uno ocupado.
3. Los equipos se hacen cuando se quiera: persona a persona o con «Repartir a todos al azar».
4. «Liberar» suelta el móvil de alguien para que otro pueda elegir ese nombre.

La lista se conserva al empezar otra partida. **Los nombres reales no van en el repositorio, que es público.**

## Comandos

- `npm test`: todas las pruebas (Vitest)
- `npm run tipos`: comprueba los tipos (TypeScript estricto)
- `npm run build`: compila Control, Pantalla, móvil y servidor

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

## Tecnologia

- TypeScript estricto en todo el proyecto
- React y Vite para la interfaz
- Node.js LTS y Fastify para el servidor local
- WebSocket para sincronizar ventanas y moviles
- SQLite en un unico archivo
- Vitest para las pruebas. Playwright para la partida completa está pendiente

## Datos

Se guardan fuera del repositorio, en `~/Library/Application Support/La Ruleta/`:
base de datos, fotos de los invitados, musica propia, copias de seguridad y
registros. Nada de eso se versiona.

## Material de referencia

El prompt original (`prompt-la-ruleta-macbook.md`) y el prototipo en una
pagina (`La ruleta de Carmencita y Pepe.html`) estan en el directorio de
trabajo pero **no se versionan**: ver `.gitignore`.
