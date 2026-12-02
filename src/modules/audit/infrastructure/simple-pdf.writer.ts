/**
 * Generador PDF 1.4 mínimo y sin dependencias para constancias de texto:
 * fuente Courier (monoespaciada, WinAnsiEncoding), tamaño carta, paginación
 * automática y corte de líneas largas. Suficiente para reportes probatorios
 * legibles e imprimibles; la integridad la aporta la firma, no el formato.
 */
const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 50;
const FONT_SIZE = 8;
const LEADING = 11;
const MAX_CHARS = 100;
const LINES_PER_PAGE = Math.floor((PAGE_HEIGHT - 2 * MARGIN) / LEADING);

export function renderTextPdf(title: string, lines: string[]): Buffer {
  const wrapped = [title, "=".repeat(Math.min(title.length, MAX_CHARS)), ""]
    .concat(lines)
    .flatMap(wrapLine);

  const pages: string[][] = [];
  for (let i = 0; i < wrapped.length; i += LINES_PER_PAGE) {
    pages.push(wrapped.slice(i, i + LINES_PER_PAGE));
  }
  if (pages.length === 0) {
    pages.push([]);
  }

  // Objetos: 1 catálogo, 2 páginas, 3 fuente, luego (página, contenido) por hoja.
  const objects: Buffer[] = [];
  const pageRefs = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objects.push(latin1("<< /Type /Catalog /Pages 2 0 R >>"));
  objects.push(
    latin1(`<< /Type /Pages /Kids [${pageRefs}] /Count ${pages.length} >>`),
  );
  objects.push(
    latin1(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>",
    ),
  );

  pages.forEach((pageLines, index) => {
    const footer = `Pagina ${index + 1} de ${pages.length}`;
    const stream = latin1(
      [
        "BT",
        `/F1 ${FONT_SIZE} Tf`,
        `${LEADING} TL`,
        `${MARGIN} ${PAGE_HEIGHT - MARGIN} Td`,
        ...pageLines.map((line) => `(${escapePdf(line)}) '`),
        "ET",
        "BT",
        `/F1 ${FONT_SIZE} Tf`,
        `${MARGIN} ${MARGIN / 2} Td`,
        `(${escapePdf(footer)}) Tj`,
        "ET",
      ].join("\n"),
    );
    objects.push(
      latin1(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
          `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      ),
    );
    objects.push(
      Buffer.concat([
        latin1(`<< /Length ${stream.length} >>\nstream\n`),
        stream,
        latin1("\nendstream"),
      ]),
    );
  });

  const chunks: Buffer[] = [latin1("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")];
  const offsets: number[] = [];
  let length = chunks[0].length;
  objects.forEach((body, i) => {
    offsets.push(length);
    const chunk = Buffer.concat([
      latin1(`${i + 1} 0 obj\n`),
      body,
      latin1("\nendobj\n"),
    ]);
    chunks.push(chunk);
    length += chunk.length;
  });

  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(length),
    "%%EOF",
  ].join("\n");
  chunks.push(latin1(xref));
  return Buffer.concat(chunks);
}

function wrapLine(line: string): string[] {
  if (line.length <= MAX_CHARS) {
    return [line];
  }
  const parts: string[] = [];
  for (let i = 0; i < line.length; i += MAX_CHARS) {
    parts.push((i === 0 ? "" : "  ") + line.slice(i, i + MAX_CHARS));
  }
  return parts;
}

function escapePdf(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** WinAnsi ≈ Latin-1 para el español; lo que no cabe se reemplaza por `?`. */
function latin1(text: string): Buffer {
  return Buffer.from(
    text.replace(/[^\x00-\xFF]/g, "?"),
    "latin1",
  );
}
