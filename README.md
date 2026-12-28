# Fósforo y Sal

Juego 3D en el navegador donde pilotas drones por archipiélagos generados por código. Funciona en local y se juega con teclado y ratón o con mando.

## Qué necesitas

- Un navegador moderno con WebGL 2 (Chrome, Firefox o Edge).
- Node.js 22.13 o superior.

## Cómo jugar

En Linux o macOS:

```bash
bash fosforo.sh
```

En Windows, abre `fosforo.bat`. También puedes lanzarlo a mano:

```bash
npm install
npm run build
npm start
```

Después abre `http://127.0.0.1:4780` en el navegador.

## Controles básicos

| Acción | Teclado y ratón | Mando |
|---|---|---|
| Moverse / alabear | `W A S D` | Palanca izquierda |
| Girar | Ratón, `Q` y `E` | Palanca derecha |
| Subir / bajar | `Espacio` / `C` | `RT` / `LT` |
| Cambiar entre vuelo vertical y avión | `F` | `A` |
| Turbo | `Shift` izquierdo | `L3` |
| Fijar objetivo / disparar | Clic derecho / Clic izquierdo | `LB` / `RB` |
| Cambiar de arma / bengalas | `R` / `X` | `X` / `B` |
| Cámara / mapa / pausa | `V` / `M` / `Esc` | `Y` / Cruceta / Menú |

## Pruebas

```bash
npm test
```
