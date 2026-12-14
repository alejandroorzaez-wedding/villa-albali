# Villa Albali 1ºC: visor web

Visor three.js (React Three Fiber, como el de Navantia) del modelo de Blender.

- **Abrir:** doble clic en `web/abrir_visor.bat` (arranca en http://localhost:5181 y abre el navegador).
- **Vistas:** Planta (desde arriba, cortada a 1,20 m, con los muros en macizo), Maqueta 3D (sin techos) y Exterior.
- **Ratón:** arrastrar para girar, botón derecho para desplazar, rueda para acercar. En planta solo gira sobre el eje vertical.
- **Estancias:** la lista o un clic en el suelo lleva a la estancia y muestra su ficha (m² del plano y del modelo, altura libre).
- **Medir:** dos clics; en planta la medida es horizontal. Esc para salir.
- **Corte:** el deslizador cambia la altura del corte horizontal (también en la maqueta).

El modelo sale de `OneDrive\Documentos\Villa Albali\exports` (script `02_exportar.py` de Blender); `npm run dev` lo copia
a `web/public/modelo` cada vez que arranca.

**En internet:** https://alejandroorzaez-wedding.github.io/villa-albali/ (GitHub Pages, repositorio público
`alejandroorzaez-wedding/villa-albali`). Cada vez que se sube un cambio a `main`, GitHub lo compila y lo publica
(`.github/workflows/publicar.yml`). Para actualizar el modelo: exportar desde Blender, `npm run datos` en `web`, y subir
`web/public/modelo` con un commit.
