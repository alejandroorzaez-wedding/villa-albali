# Villa Albali 1ºC: visor web

Visor three.js (React Three Fiber, como el de Navantia) del modelo de Blender.

- **Abrir:** doble clic en `web/abrir_visor.bat` (arranca en http://localhost:5181 y abre el navegador).
- **Vistas:** Planta (desde arriba, cortada a 1,20 m, con los muros en macizo), Maqueta 3D (sin techos) Exterior y Paseo.
- **Paseo:** recorrido en primera persona a 1,65 m de altura, con techos y una luz por estancia. En el ordenador se mira
  arrastrando con el ratón (como en un juego: a la derecha, mira a la derecha) y se anda con W A S D o las flechas (Mayús para ir más rápido); en el móvil, arrastrando con el
  dedo y con el joystick. No se atraviesan paredes, armarios ni barandillas, y se puede salir a la terraza y al tendedero.
  Elegir una estancia en la lista lleva a ella.
- **Ratón:** arrastrar para girar, botón derecho para desplazar, rueda para acercar. En planta solo gira sobre el eje vertical.
- **Estancias:** la lista o un clic en el suelo lleva a la estancia y muestra su ficha (m² del plano y del modelo, altura libre).
- **Medir:** primer clic en el punto de partida y segundo hacia donde medir. La medida va siempre recta, de este a oeste o de
  norte a sur (según hacia dónde se mueva el ratón), en horizontal a la altura del primer punto, y sus extremos se ajustan
  a la pared más cercana (a menos de 30 px en pantalla, o 30 cm). Punto rojo: ajustado a una pared. Esc para salir.
- **Suelo:** porcelánico Pamesa Nera Nogal 20x120 mate en toda la vivienda (suelo continuo, también cocina y baños).
- **Cocina:** muebles de `03_cocina.py` (Blender). Pared de la encimera: bajos y altos hasta el techo en roble claro,
  encimera y frontal de piedra blanca, fregadero, lavavajillas de inox y placa con extractor, y tira de LED bajo los altos.
  Enfrente: torre de horno y microondas, nevera americana Samsung (91 x 178 x 72 cm) con altillo y remate blanco.
  El panel "Bajos de la cocina" cambia los frentes de los bajos entre puertas y cajones (el modelo trae los dos juegos).
  Texturas de `textura_cocina.py` (proyecto de Unreal): `roble_cocina` y `encimera_blanca`, sobre las UV del modelo en metros.
- **Corte:** el deslizador cambia la altura del corte horizontal (también en la maqueta).

El modelo sale de `OneDrive\Documentos\Villa Albali\exports` (script `02_exportar.py` de Blender); `npm run dev` lo copia
a `web/public/modelo` cada vez que arranca.

**En internet:** https://alejandroorzaez-wedding.github.io/villa-albali/ (GitHub Pages, repositorio público
`alejandroorzaez-wedding/villa-albali`). Cada vez que se sube un cambio a `main`, GitHub lo compila y lo publica
(`.github/workflows/publicar.yml`). Para actualizar el modelo: exportar desde Blender, `npm run datos` en `web`, y subir
`web/public/modelo` con un commit.
