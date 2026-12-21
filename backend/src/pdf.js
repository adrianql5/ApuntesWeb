import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { escanearTodo } from './scanner.js';
import { obsidianAMarkdown } from './markdown.js';
import { ORDINAL_CURSO, nombreCuatri } from './render.js';

// Los PDFs se maquetan con Typst usando la plantilla personal @local/informe
// (la misma que usa md2pdf): portada, índice, cabecera y numeración de página.
// El Markdown de las notas lo interpreta cmarker y las fórmulas LaTeX, mitex.
const PAQUETES_TYPST = [
  '#import "@local/informe:0.1.0": informe',
  '#import "@preview/cmarker:0.1.10"',
  '#import "@preview/mitex:0.2.8": mitex',
].join('\n');

// Las imágenes de las bóvedas son recortes a resolución completa (PNG de hasta
// 3 MB); dentro del PDF basta con 1400 px en JPEG. Se convierten con sips (macOS)
// a una caché en /tmp; si sips falla se usa el original.
const DIR_CACHE_IMG = join(tmpdir(), 'apuntesweb-pdf-img');
const IMG_UMBRAL = 300 * 1024;

function imagenParaPdf(abs) {
  try {
    const st = statSync(abs);
    if (st.size < IMG_UMBRAL || !/\.(png|jpe?g)$/i.test(abs)) return abs;
    const transparente = /hasAlpha: yes/.test(execFileSync('sips', ['-g', 'hasAlpha', abs], { encoding: 'utf8' }));
    const ext = transparente ? 'png' : 'jpg';
    const clave = createHash('sha1').update(`${abs}:${st.mtimeMs}`).digest('hex');
    const salida = join(DIR_CACHE_IMG, `${clave}.${ext}`);
    if (!existsSync(salida)) {
      mkdirSync(DIR_CACHE_IMG, { recursive: true });
      // Con transparencia se mantiene PNG (JPEG la pintaría de negro); solo se reduce
      const formato = transparente ? ['-s', 'format', 'png'] : ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80'];
      execFileSync('sips', ['-Z', '1400', ...formato, abs, '--out', salida], { stdio: 'ignore' });
    }
    return salida;
  } catch {
    return abs;
  }
}

// Texto Typst entre comillas
const cadena = (s) => JSON.stringify(s);

// Documento Typst de una asignatura: cada nota es un capítulo en página nueva
function documentoTypst({ titulo, subtitulo, asignatura, fecha, archivosNotas }) {
  const capitulos = archivosNotas.map(({ titulo: t, archivo }) => `#nota(${cadena(t)}, ${cadena(archivo)})`);
  return `${PAQUETES_TYPST}

// El índice solo lista los temas, no cada apartado
#set outline(depth: 1)
#show: informe.with(titulo: ${cadena(titulo)}, subtitulo: ${cadena(subtitulo)},
  asignatura: ${cadena(asignatura)}, fecha: ${cadena(fecha)})
// Los títulos de las notas ya traen su número ("3. Memoria virtual")
#set heading(numbering: none)
// Citas y callouts de Obsidian: recuadro con barra lateral
#show quote.where(block: true): it => block(width: 100%, inset: 8pt, radius: 2pt,
  fill: luma(246), stroke: (left: 2pt + rgb("#1a4f9c")), it.body)

// Imagen centrada a su tamaño natural, pero como mucho al 85 % del ancho
// y 12 cm de alto (las capturas a pantalla completa no ocupan la página entera)
#let imagen(path) = layout(area => {
  let natural = measure(image(path))
  let ancho = calc.min(natural.width, 0.85 * area.width,
    natural.width * (12cm / calc.max(natural.height, 1pt)))
  align(center, image(path, width: ancho))
})

#let nota(titulo, archivo) = {
  pagebreak(weak: true)
  heading(level: 1, titulo)
  // Los "# " de la nota pasan a nivel 2 para quedar por debajo del título del tema
  cmarker.render(read(archivo), math: mitex, h1-level: 2,
    scope: (image: (path, alt: none) => imagen(path)))
}

${capitulos.join('\n')}
`;
}

// Si un PDF supera este tamaño (GitHub avisa a partir de 50 MB y rechaza >100 MB)
// se divide por temas en partes: <id>-parte-1.pdf, <id>-parte-2.pdf…
const PDF_MAX_BYTES = (Number(process.env.APUNTES_PDF_MAX_MB) || 45) * 1024 * 1024;

// Partes publicadas de una asignatura: ['pdf/<id>.pdf'] o ['pdf/<id>-parte-1.pdf', …]
export function pdfsAsignatura(dirSalida, id) {
  const dirPdf = join(dirSalida, 'pdf');
  if (!existsSync(dirPdf)) return [];
  if (existsSync(join(dirPdf, `${id}.pdf`))) return [`pdf/${id}.pdf`];
  const re = new RegExp(`^${id}-parte-(\\d+)\\.pdf$`);
  return readdirSync(dirPdf)
    .map((f) => [f, re.exec(f)])
    .filter(([, m]) => m)
    .sort((x, y) => x[1][1] - y[1][1])
    .map(([f]) => `pdf/${f}`);
}

function comprobarTypst() {
  try {
    execFileSync('typst', ['--version'], { stdio: 'ignore' });
  } catch {
    throw new Error('No se encontró typst para generar PDFs. Instálalo con: brew install typst');
  }
}

export async function generarPdfs(config, { soloCambiadas = false } = {}) {
  comprobarTypst();
  const vaults = escanearTodo(config);
  const dirPdf = join(config.rutaSalida, 'pdf');
  mkdirSync(dirPdf, { recursive: true });

  // Con --solo-cambiadas: regenera solo asignaturas con notas modificadas
  let filtro = null;
  if (soloCambiadas) {
    const { notasCambiadas } = await import('./diff.js');
    const cambiadas = notasCambiadas(config);
    filtro = new Set();
    for (const v of vaults) {
      for (const a of v.asignaturas) {
        if (a.notas.some((n) => cambiadas.has(n.ruta))) filtro.add(`${v.curso}-${v.cuatri}-${a.slug}`);
      }
    }
    if (filtro.size === 0) {
      console.log('PDF: ninguna asignatura con cambios.');
      return;
    }
  }

  const dirTmp = join(tmpdir(), `apuntesweb-pdf-${process.pid}`);
  mkdirSync(dirTmp, { recursive: true });
  const fecha = new Date().toLocaleDateString('es-ES', { year: 'numeric', month: 'long' });
  let fallidas = 0;

  try {
    for (const v of vaults) {
      for (const a of v.asignaturas) {
        const id = `${v.curso}-${v.cuatri}-${a.slug}`;
        if (filtro && !filtro.has(id)) continue;

        // Una carpeta por asignatura con el Markdown ya convertido de cada nota
        const dirAsig = join(dirTmp, id);
        mkdirSync(dirAsig, { recursive: true });
        const notas = a.notas.map((n, i) => {
          const archivo = `nota-${i + 1}.md`;
          writeFileSync(join(dirAsig, archivo), obsidianAMarkdown(readFileSync(n.ruta, 'utf8'), a, v, dirname(n.ruta), imagenParaPdf));
          return { titulo: n.titulo, archivo };
        });

        const temas = (desde, hasta) => (hasta - desde === 1 ? `tema ${hasta}` : `temas ${desde + 1}–${hasta}`);

        // Compila las notas [desde, hasta) en un PDF y devuelve su tamaño
        const compilar = (desde, hasta, ruta, parte) => {
          const typ = join(dirAsig, `${basename(ruta, '.pdf')}.typ`);
          writeFileSync(typ, documentoTypst({
            titulo: a.nombre + (parte ? ` (parte ${parte})` : ''),
            subtitulo: 'Apuntes · ' + (parte ? `${temas(desde, hasta)} de ${notas.length}` : `${notas.length} temas`),
            asignatura: `${ORDINAL_CURSO[v.curso] ?? `Curso ${v.curso}`} · ${nombreCuatri(v.cuatri)}`,
            fecha,
            archivosNotas: notas.slice(desde, hasta),
          }));
          // --root / para que typst pueda leer las imágenes por ruta absoluta
          execFileSync('typst', ['compile', '--root', '/', typ, ruta], { stdio: ['ignore', 'ignore', 'pipe'] });
          return statSync(ruta).size;
        };

        // Se borra cualquier versión anterior (entera o por partes) antes de generar
        for (const f of pdfsAsignatura(config.rutaSalida, id)) rmSync(join(config.rutaSalida, f));

        try {
          const rutaEntera = join(dirPdf, `${id}.pdf`);
          const tamano = compilar(0, notas.length, rutaEntera, null);
          if (tamano <= PDF_MAX_BYTES || notas.length < 2) {
            console.log(`  ✓ pdf/${id}.pdf (${notas.length} temas, ${(tamano / 1048576).toFixed(1)} MB)`);
            continue;
          }

          // Demasiado grande: repartir los temas en el mínimo nº de partes que quepan
          rmSync(rutaEntera);
          let partes = Math.ceil(tamano / PDF_MAX_BYTES);
          for (;;) {
            const porParte = Math.ceil(notas.length / partes);
            const generadas = [];
            let cabe = true;
            for (let p = 0, desde = 0; desde < notas.length; p++, desde += porParte) {
              const hasta = Math.min(desde + porParte, notas.length);
              const ruta = join(dirPdf, `${id}-parte-${p + 1}.pdf`);
              const t = compilar(desde, hasta, ruta, p + 1);
              generadas.push({ ruta, t, desde, hasta });
              if (t > PDF_MAX_BYTES && hasta - desde > 1) cabe = false;
            }
            if (cabe || partes >= notas.length) {
              generadas.forEach((g, i) => {
                console.log(`  ✓ pdf/${id}-parte-${i + 1}.pdf (${temas(g.desde, g.hasta)}, ${(g.t / 1048576).toFixed(1)} MB)`);
              });
              break;
            }
            for (const g of generadas) rmSync(g.ruta);
            partes++;
          }
        } catch (err) {
          // Un fallo de typst en una asignatura no impide generar las demás
          fallidas++;
          console.error(`  ✗ pdf/${id}: typst falló\n${String(err.stderr ?? err.message).trim()}`);
        }
      }
    }
  } finally {
    rmSync(dirTmp, { recursive: true, force: true });
  }
  if (fallidas) throw new Error(`PDF: ${fallidas} asignatura(s) no se pudieron generar.`);
}
