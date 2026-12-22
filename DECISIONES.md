# Decisiones

Cosas que se eligieron por sencillez y son fáciles de cambiar.

## Reglas (`juego/`)
- Todo son funciones puras: `aplicar(partida, accion, azar)` devuelve un resultado nuevo y no modifica nada.
- Los puntos no se guardan: se calculan sumando el `historial`. Así siempre coinciden y deshacer no puede dejarlos desfasados.
- El motor no lleva cronómetro. Recibe `tiempoAgotado` y lo trata como fallo; el reloj es del servidor.
- Un ajuste manual nunca deja a un equipo por debajo de cero.
- Desempate: una ronda extra solo con los equipos empatados.

## Datos (`servidor/`)
- SQLite con `node:sqlite` (incluido en Node): evita una dependencia nativa. Es experimental en Node 22 y 24 y saca un aviso al arrancar.
- La partida se guarda como registro de acciones con su semilla y se reproduce al reabrir. Más pequeño y fiable que volcar el estado entero.
- Cada acción lleva un id de cliente único: reintentarla no la aplica dos veces.
- Copias con `backup()` de SQLite (nunca copiando el archivo en uso); se conservan las 10 últimas.
- Restaurar exige la base cerrada y guarda antes una copia `antes-de-restaurar`.

## Pendiente de decidir
- Node del equipo de desarrollo es v25 (no LTS). El prompt pide LTS 22/24.
