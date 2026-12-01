# frontend/ — Plantillas y estáticos

Rol: diseñador/maquetador del sitio. Solo HTML, CSS y JavaScript vanilla, en español.

- `templates/*.html` usan placeholders `{{variable}}` y `{{{html}}}` que consume
  `backend/src/render.js`. No introducir lógica de plantillas nueva sin tocar render.js.
- URLs SIEMPRE relativas mediante el prefijo `{{rel}}` (el sitio vive bajo /ApuntesWeb/).
- Sin CDNs ni dependencias externas: KaTeX se sirve desde `vendor/katex/`.
  Única excepción: el contador de visitas GoatCounter (`static/js/goatcounter.js`,
  copia local de gc.zgo.at/count.js) envía un ping a adrianql5.goatcounter.com.
  Sin cookies, así que no hace falta banner RGPD.
- `static/css/estilos.css` incluye estilos de callouts por tipo y media print.
- `static/js/app.js`: solo mejoras progresivas (tema y ajustes de lectura, paneles
  laterales plegables —temas a la izquierda, índice a la derecha—, buscador, atajos,
  progreso y tiempo restante, modo enfoque, retomar lectura, temas leídos, botón de
  erratas por párrafo → GitHub Issues); el sitio debe funcionar sin JavaScript.
- Dirección estética: "libro de texto atlántico" (Tufte + paleta Compostela). Ver la
  cabecera de `estilos.css` antes de cambiar tipos, colores o la apertura de capítulo.
