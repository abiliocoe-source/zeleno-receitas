// PDF mínimo escrito à mão (sem dependência), com uma linha de texto simples por página.
// Texto só ASCII, sem parênteses nem barra invertida. Offsets do xref calculados de verdade.
export function pdfComPaginas(textosPorPagina: string[][]): Buffer {
  const n = textosPorPagina.length;
  const objetos: string[] = [];
  // 1 catálogo, 2 páginas, 3 fonte, depois (página, conteúdo) por página
  const idsPagina = textosPorPagina.map((_, i) => 4 + i * 2);
  objetos[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objetos[2] = `<< /Type /Pages /Kids [${idsPagina.map((id) => `${id} 0 R`).join(" ")}] /Count ${n} >>`;
  objetos[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  textosPorPagina.forEach((linhas, i) => {
    const idPag = 4 + i * 2;
    const idCont = idPag + 1;
    const fluxo = `BT /F1 10 Tf 12 TL 20 760 Td ${linhas.map((l) => `(${l}) Tj T*`).join(" ")} ET`;
    objetos[idPag] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${idCont} 0 R >>`;
    objetos[idCont] = `<< /Length ${fluxo.length} >>\nstream\n${fluxo}\nendstream`;
  });
  let saida = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objetos.length; id++) {
    offsets[id] = saida.length;
    saida += `${id} 0 obj\n${objetos[id]}\nendobj\n`;
  }
  const xref = saida.length;
  saida += `xref\n0 ${objetos.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objetos.length; id++) saida += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  saida += `trailer\n<< /Size ${objetos.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(saida, "latin1");
}
