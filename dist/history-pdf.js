function downloadHistoryPdf(eventName, date, pairings) {
  // Draw with browser fonts so names can use the same scripts as the app.
  const width = 595;
  const height = 842;
  const margin = 42;
  const lineHeight = 19;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  context.scale(scale, scale);

  const parts = [];
  const offsets = [0];
  const pageIds = [];
  let byteLength = 0;

  function append(part) {
    parts.push(part);
    byteLength += typeof part === 'string' ? part.length : part.byteLength;
  }

  function writeObject(id, ...body) {
    offsets[id] = byteLength;
    append(`${id} 0 obj\n`);
    body.forEach(append);
    append('\nendobj\n');
  }

  let y;
  function startPage() {
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#111';
    context.font = 'bold 20px sans-serif';
    context.fillText('Gift history', margin, margin + 20);
    context.font = '13px sans-serif';
    y = margin + 44;
  }

  function finishPage() {
    const jpeg = Uint8Array.from(atob(canvas.toDataURL('image/jpeg', 0.95).split(',')[1]), byte => byte.charCodeAt(0));
    const pageId = 3 + pageIds.length * 3;
    const imageId = pageId + 1;
    const contentId = pageId + 2;
    const content = `q ${width} 0 0 ${height} 0 0 cm /PageImage Do Q\n`;
    pageIds.push(pageId);
    writeObject(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /PageImage ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    writeObject(imageId, `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`, jpeg, '\nendstream');
    writeObject(contentId, `<< /Length ${content.length} >>\nstream\n${content}endstream`);
  }

  function writeLine(line) {
    if (y > height - margin) {
      finishPage();
      startPage();
    }
    context.fillText(line, margin, y);
    y += lineHeight;
  }

  function writeWrapped(text) {
    const maxWidth = width - 2 * margin;
    let line = '';
    for (const word of text.trim().split(/\s+/u)) {
      const candidate = line ? `${line} ${word}` : word;
      if (context.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) writeLine(line);
      line = '';
      for (const character of word) {
        if (context.measureText(line + character).width > maxWidth) {
          writeLine(line);
          line = '';
        }
        line += character;
      }
    }
    if (line) writeLine(line);
  }

  append('%PDF-1.4\n');
  startPage();
  writeWrapped(eventName);
  writeWrapped(date);
  y += lineHeight;
  pairings.forEach((pairing, index) => writeWrapped(`${index + 1}. ${pairing}`));
  finishPage();
  writeObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  writeObject(2, `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`);

  const xref = byteLength;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  offsets.slice(1).forEach(offset => append(`${String(offset).padStart(10, '0')} 00000 n \n`));
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const url = URL.createObjectURL(new Blob(parts, { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${eventName.replace(/[<>:"/\\|?*]/g, '-').trim() || 'Gift'} history.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
