# Fósforo y Sal

Juego 3D de mundo libre en el navegador en el que pilotas drones con misiles por archipiélagos generados enteros por código. Funciona en local, se guarda en tu propio equipo y se puede jugar tanto con teclado y ratón como con mando.

## Qué incluye

- **Mundos procedurales:** cada archipiélago, isla y escenario se genera por código y se guarda en local.
- **Vuelo dual:** alterna en cualquier momento entre vuelo vertical (estacionario) y modo avión, con poscombustión, fijado de blancos, distintas armas y bengalas.
- **Controles completos y reconfigurables:** soporte nativo para teclado + ratón y mando (Gamepad API), personalizable desde Ajustes.
- **Narrativa con IA opcional:** si añades una clave de API, un modelo de lenguaje genera mundos, encargos y conversaciones; sin clave, el propio juego lo resuelve todo en local.

## Detalles técnicos

- **Stack web moderno:** escrito en **TypeScript**, empaquetado con **Vite** y renderizado en **WebGL 2** con presets de calidad escalables.
- **Servidor y persistencia 100 % locales:** corre en `http://127.0.0.1:4780` guardando mundos, progreso y ajustes en **SQLite** (`data/fosforo.sqlite`). Si se configura una clave de IA opcional, se almacena cifrada en `data/llave.bin` y nunca se incluye al exportar un mundo.
- **Pruebas automatizadas y capturas:** incluye suite de tests unitarios, batería de casos específicos (`test:casos`) y un sistema de capturas automatizadas en navegador headless (`npm run capturas`) para verificar escenas y rendimiento visual.

## Qué necesitas

- Navegador reciente con **WebGL 2** (Chrome, Edge o Firefox) y tarjeta gráfica.
- **Node.js 22.13 o superior** (en Linux/macOS el lanzador puede descargar una copia local de Node dentro del proyecto si no lo tienes).

## Cómo arrancar el juego

### Opción rápida

En Linux y macOS:

```bash
bash fosforo.sh
```

En Windows, ejecuta `fosforo.bat`. La primera vez instala dependencias y compila; después abre `http://127.0.0.1:4780`. Deja abierta la terminal mientras juegas.

### Paso a paso

```bash
npm install
npm run build
npm start
```

## Controles por defecto

| Acción | Teclado y ratón | Mando |
|---|---|---|
| Moverse o alabear | `W A S D` | Palanca izquierda |
| Girar el morro | Ratón, `Q` y `E` | Palanca derecha |
| Subir y bajar | `Espacio` y `C` | `RT` y `LT` |
| Cambiar entre vertical y avión | `F` | `A` |
| Poscombustión | `Shift` izquierdo | `L3` |
| Fijar blanco | Clic derecho | `LB` |
| Disparar / lanzar | Clic izquierdo | `RB` |
| Cambiar de arma | `R` o rueda del ratón | `X` |
| Bengalas | `X` | `B` |
| Vista exterior o cabina | `V` | `Y` |
| Mapa | `M` | Cruceta izquierda |
| Soltar ratón sin pausar | `Tab` | Vista |
| Terminar el vuelo | `Enter` | Cruceta derecha |
| Pausa | `Esc` | Menú |

## Variables de entorno opcionales

| Variable | Uso |
|---|---|
| `FREEAI_API_KEY` | Clave de IA opcional (si prefieres no guardarla en el juego) |
| `FOSFORO_PUERTO` | Puerto alternativo en lugar de `4780` |
| `FOSFORO_DATOS` | Carpeta alternativa para partidas y base de datos |
| `FOSFORO_NAVEGADOR` | Ruta de Chrome/Chromium para capturas automatizadas |

## Pruebas

```bash
npm test
npm run test:casos
npm run capturas
```

## Problemas frecuentes

- **Va a tirones:** baja la calidad gráfica en Ajustes (Ultra requiere buena GPU).
- **Aviso de WebGL 2:** activa la aceleración por hardware en el navegador.
- **Puerto ocupado:** lanza con `FOSFORO_PUERTO=4781 bash fosforo.sh`.
