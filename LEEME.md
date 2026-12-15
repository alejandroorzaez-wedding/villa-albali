# Villa Albali 1ºC: visor web

Visor three.js (React Three Fiber, como el de Navantia) del modelo de Blender.

- **Abrir:** doble clic en `web/abrir_visor.bat` (arranca en http://localhost:5181 y abre el navegador).
- **Pensado para el móvil (15/12):** pantalla completa con una barra abajo (Planta, 3D, Paseo y «•••»); el resto de opciones sube en
  una hoja desde «•••». En ordenador, lo mismo con las opciones fijas a la derecha. Interfaz en `Interfaz.jsx`.
- **Gestos:** un dedo mueve el plano, gira la casa (3D) o mira alrededor (Paseo); dos dedos acercan y desplazan, y en el Paseo avanzan
  (al abrirlos) o retroceden; un toque elige habitación o, en el Paseo, camina hasta ahí; doble toque, acerca a ese punto. Con el ratón:
  arrastrar, rueda, clic y doble clic; en 3D, botón derecho para desplazar. La casa no se puede perder de vista, y «Centrar» la recoloca.
- **Habitaciones:** al tocar una, la cámara se acerca a ella (Planta y 3D; `encuadrarEstancia`) y sale su tarjeta con los m² y «Entrar», que baja la cámara hasta ella y empieza el paseo.
- **Paseo:** a 1,65 m de altura, con techos. Se camina por el trayecto más corto sin atravesar paredes ni muebles: `rejilla.js` dibuja el
  modelo en una cuadrícula de 5 cm al entrar (y al quitar muebles) y busca el camino. También con W A S D o las flechas (Mayús, más rápido).
  El miniplano dice dónde se está y, al abrirlo, lleva a otra habitación.
- **Volumen de las paredes (solo en la web):** en el Paseo, sombra suave en rincones y encuentros con techo, suelo y muebles (`volumen.js`:
  rejilla 3D de distancias que se calcula al cargar y al quitar muebles). Paredes en blanco cálido y techo en blanco neutro (`PINTURA`, en `Modelo.jsx`).
- **Medir:** primer clic en el punto de partida y segundo hacia donde medir. La medida va siempre recta, de este a oeste o de
  norte a sur (según hacia dónde se mueva el ratón), en horizontal a la altura del primer punto, y sus extremos se ajustan
  a la pared más cercana (a menos de 30 px en pantalla, o 30 cm). Punto rojo: ajustado a una pared. Esc para salir.
- **Suelo:** porcelánico Pamesa Nera Nogal 20x120 mate en toda la vivienda (suelo continuo, también cocina y baños).
- **Cocina:** muebles de `03_cocina.py` (Blender). Pared de la encimera: altos hasta el techo en roble claro, bajos en
  beige, encimera y frontal de piedra blanca, placa de 60 cm junto a la fachada (con grupo filtrante en el alto),
  lavavajillas de inox y fregadero hacia la puerta, y tira de LED bajo los altos. Enfrente: torre de horno y microondas,
  nevera americana Samsung (91 x 178 x 72 cm) con altillo y remate blanco (la parte baja de la torre, en beige). A continuación, barra de
  roble fina de 175 x 33 cm a 0,90 m, con una pata de acero, y dos taburetes altos con respaldo. Puerta corredera por el lado del recibidor.
  Tendedero: lavadora secadora a la derecha según se sale. Texturas de `textura_cocina.py` (proyecto de Unreal).
- **Muebles:** se quitan y se ponen por habitación (propiedad `estancia` de cada objeto de Blender). Los bajos de la cocina, siempre con cajones.
- **Fijo, sin opción (Alex, 15/12):** corte horizontal a 2,75 m, nombres y m² a la vista, puertas puestas, sin techos (solo se ven en el Paseo) y sin entorno.
- **Estancia elegida (rayos X):** en 3D, lo que tapa la estancia elegida (paredes, techos,
  fachada, muebles de otras estancias) se vuelve un velo translúcido y la estancia se ve entera. Al pulsar o medir,
  el velo se atraviesa. Está en `Modelo.jsx`
  (`RX`, `FANTASMA`): cada fragmento mira si el rayo de la cámara entra después en la estancia.

El modelo sale de `OneDrive\Documentos\Villa Albali\exports` (script `02_exportar.py` de Blender); `npm run dev` lo copia
a `web/public/modelo` cada vez que arranca.

**Memoria de calidades (15/12):** ventanas de PVC gris mate con persiana (todas de 1,20 m de alto; 1,80 m de ancho en salón y dormitorio principal, 1,50 m en los otros dos), paredes y carpintería en RAL 9010,
armario del dormitorio principal con tres hojas, celosía de tubo 50x20 con paño de 1,20 m. Baños en `04_banos.py` y mecanismos,
termostatos, portero, registro, grifo y luz de terraza y downlights en `05_instalaciones.py` (posiciones aproximadas: no hay plano
de electricidad). Azulejo Cromat Marfil solo en ducha y bañera; el rayado va en la pared ancha y el liso en el resto (`RAYADO_EN`).
Salón-comedor en `06_salon.py` (15/12): sofá Natuzzi Klaus de 2,65 m, tele de 75" enfrente y mesa Tofteryd; de IKEA, con las medidas
de su web: 4 EKET multimedia en nogal (2,80 m), 2 lámparas Jakobsbyn/Jällby con Hue de globo a 2200 K y mesa auxiliar Holmerud. El resto
(visillos, y la mesa redonda con sus sillas, ahora apagadas con `COMEDOR = False`) está modelado a ojo a partir del tour virtual de Twinmotion de Alex.
Terraza y tendedero en `07_terraza.py`: gres gris mate 60x60 con rodapié del mismo material (la memoria solo fija "baldosas cerámicas C3";
formato y color, del tour). Cocina con tres downlights extraplanos de 22,5 cm.
Todo se genera sin abrir Blender con `scripts/generar.py -- exportar guardar`.

**Texturas:** las fuentes en JPG están en `web/texturas` (las escriben los scripts `textura_*.py` del proyecto de Unreal).
`npm run texturas` las pasa a WebP en `web/public/texturas`, cada una al tamaño que hace falta en pantalla
(`scripts/optimizar-texturas.mjs`). Hay que volver a ejecutarlo cuando cambia una textura.

**Carga rápida (14/12):** el visor baja algo más de 1 MB (antes, 2,4 MB). El modelo se enseña en cuanto llega, con el
color medio de cada acabado. Las texturas se piden después (en una conexión lenta no le quitan ancho de banda al
modelo), se preparan sin bloquear la página y se ponen cuando están. Las librerías van en un archivo aparte
(`librerias-*.js`), que no cambia al publicar. Medido en local con Chrome, sin caché:

| Red simulada | Antes | Ahora: modelo | Ahora: con texturas |
|---|---|---|---|
| Fibra (100 Mbit/s) | 1,7 s | 1,0 s | 1,1 s |
| 4G (10 Mbit/s) | 3,4 s | 1,2 s | 1,7 s |
| Móvil lento (1,6 Mbit/s) | 14,3 s | 3,4 s | 6,6 s |

La página marca en `<html>` cuándo se ven el modelo y las texturas (`data-modelo` y `data-texturas`, en ms).

**En internet:** https://alejandroorzaez-wedding.github.io/villa-albali/ (GitHub Pages, repositorio público
`alejandroorzaez-wedding/villa-albali`). Cada vez que se sube un cambio a `main`, GitHub lo compila y lo publica
(`.github/workflows/publicar.yml`). Para actualizar el modelo: exportar desde Blender, `npm run datos` en `web`, y subir
`web/public/modelo` con un commit.
