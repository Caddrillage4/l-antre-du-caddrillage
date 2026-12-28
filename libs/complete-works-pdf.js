/**
 * Générateur dynamique « Œuvres complètes.pdf » pour L'antre du caddrillage
 * 100 % côté client & hors-ligne (site web + app macOS) via pdf-lib + fontkit + pdf.js + JSZip.
 * Uniformise tous les récits (Romans, Nouvelles longues, Nouvelles, Poésies, Autres, Projets abandonnés)
 * en police Calibri (Carlito) taille 12 avec titre en tête, tout en conservant le PDF original
 * pour les Fictions interactives.
 */
(function (global) {
  'use strict';

  const A4_WIDTH = 595.28;
  const A4_HEIGHT = 841.89;
  const BODY_FONT_SIZE = 12;
  const BODY_LINE_HEIGHT = 17.2;

  const MONTHS_FR = {
    janvier: 1, janv: 1, jan: 1,
    fevrier: 2, fevr: 2, fev: 2,
    mars: 3, mar: 3,
    avril: 4, avr: 4,
    mai: 5,
    juin: 6,
    juillet: 7, juil: 7,
    aout: 8,
    septembre: 9, sept: 9, sep: 9,
    octobre: 10, oct: 10,
    novembre: 11, nov: 11,
    decembre: 12, dec: 12
  };

  const SECTION_DEFS = [
    { key: 'roman', title: 'Romans' },
    { key: 'nouvelle-longue', title: 'Nouvelles longues' },
    { key: 'nouvelle', title: 'Nouvelles' },
    { key: 'poesie', title: 'Poésies' },
    { key: 'fiction-interactive', title: 'Fictions interactives' },
    { key: 'autre', title: 'Autres écrits' },
    { key: 'abandoned', title: 'Projets abandonnés' }
  ];

  function toRoman(num) {
    const map = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let n = num;
    let out = '';
    for (const [val, sym] of map) {
      while (n >= val) { out += sym; n -= val; }
    }
    return out || String(num);
  }

  function normalizeForCompare(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  function parseFrenchDateToTimestamp(displayDate, fallbackCreatedAt) {
    const raw = String(displayDate || '').trim();
    if (raw) {
      const clean = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const yearMatch = clean.match(/\b(19\d{2}|20\d{2})\b/);
      if (yearMatch) {
        const year = parseInt(yearMatch[1], 10);
        let month = 1;
        for (const [mName, mNum] of Object.entries(MONTHS_FR)) {
          if (clean.includes(mName)) {
            month = mNum;
            break;
          }
        }
        const dayMatch = clean.match(/^\s*(\d{1,2})\b/);
        const day = dayMatch ? Math.max(1, Math.min(31, parseInt(dayMatch[1], 10))) : 1;
        return Date.UTC(year, month - 1, day);
      }
    }
    const ts = Number(fallbackCreatedAt);
    return Number.isFinite(ts) && ts > 0 ? ts : Number.MAX_SAFE_INTEGER;
  }

  function sanitizeTextForFont(text, font) {
    const str = String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\t/g, '    ')
      .replace(/[\u00a0\u202f\u2009\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u200a]/g, ' ')
      .replace(/[\u200b\u200c\u200d\ufeff\ufe0e\ufe0f]/g, '')
      .replace(/[\u2010\u2011\u2012]/g, '-')
      .replace(/\u2192/g, '->')
      .replace(/\u2190/g, '<-')
      .replace(/[\uD800-\uDFFF]/g, '');
    if (!font) return str;
    try {
      font.encodeText(str.replace(/\n/g, ' '));
      return str;
    } catch (_) {
      let safe = '';
      for (const ch of str) {
        if (ch === '\n') {
          safe += '\n';
          continue;
        }
        try {
          font.encodeText(ch);
          safe += ch;
        } catch (__) {
          // Ignorer les symboles non supportés (ex: emojis)
        }
      }
      return safe;
    }
  }

  function wrapLines(text, font, fontSize, maxWidth) {
    const clean = sanitizeTextForFont(text, font);
    const paragraphs = clean.split('\n');
    const allLines = [];

    for (const para of paragraphs) {
      if (!para.trim()) {
        allLines.push('');
        continue;
      }
      // Garder les ponctuations hautes françaises (: ; ! ? ») collées au mot précédent pour éviter les orphelins en début de ligne
      const rawWords = para.trim().split(/\s+/);
      const words = [];
      for (const w of rawWords) {
        if (words.length > 0 && /^[:;!?»…]+$/.test(w)) {
          words[words.length - 1] = `${words[words.length - 1]} ${w}`;
        } else {
          words.push(w);
        }
      }
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        let w = 0;
        try {
          w = font.widthOfTextAtSize(test, fontSize);
        } catch (_) {
          w = test.length * fontSize * 0.5;
        }
        if (w <= maxWidth || !current) {
          current = test;
        } else {
          allLines.push(current);
          current = word;
        }
      }
      if (current) allLines.push(current);
    }
    return allLines;
  }

  function truncateToWidth(text, font, fontSize, maxWidth) {
    const clean = sanitizeTextForFont(text, font).replace(/\n+/g, ' ').trim();
    if (!clean) return '';
    if (font.widthOfTextAtSize(clean, fontSize) <= maxWidth) return clean;
    let out = clean;
    while (out.length > 3 && font.widthOfTextAtSize(out + '…', fontSize) > maxWidth) {
      out = out.slice(0, -1);
    }
    return out.trimEnd() + '…';
  }

  /**
   * Charge Calibri (Carlito OFL, métriques 100 % identiques à Calibri) en mode statique sans subsetting
   * ni ligatures OpenType (garantit un rendu irréprochable sur Aperçu, Acrobat et tous les navigateurs).
   */
  async function loadAnthologyFonts(pdfDoc) {
    const { StandardFonts } = global.PDFLib;
    if (global.fontkit && typeof pdfDoc.registerFontkit === 'function') {
      try {
        pdfDoc.registerFontkit(global.fontkit);
        const [regResp, boldResp, italResp] = await Promise.all([
          fetch('libs/fonts/Calibri-Regular.ttf'),
          fetch('libs/fonts/Calibri-Bold.ttf'),
          fetch('libs/fonts/Calibri-Italic.ttf')
        ]);
        if (regResp.ok && boldResp.ok && italResp.ok) {
          const [regBuf, boldBuf, italBuf] = await Promise.all([
            regResp.arrayBuffer(),
            boldResp.arrayBuffer(),
            italResp.arrayBuffer()
          ]);
          const fontOpts = {
            subset: false,
            features: { liga: false, clig: false, calt: false, kern: false }
          };
          const [regular, bold, italic] = await Promise.all([
            pdfDoc.embedFont(regBuf, fontOpts),
            pdfDoc.embedFont(boldBuf, fontOpts),
            pdfDoc.embedFont(italBuf, fontOpts)
          ]);
          return { regular, bold, italic, isCalibri: true };
        }
      } catch (e) {
        console.warn('Fallback polices PDF standard (Helvetica) :', e);
      }
    }
    const [regular, bold, italic] = await Promise.all([
      pdfDoc.embedFont(StandardFonts.Helvetica),
      pdfDoc.embedFont(StandardFonts.HelveticaBold),
      pdfDoc.embedFont(StandardFonts.HelveticaOblique)
    ]);
    return { regular, bold, italic, isCalibri: false };
  }

  /**
   * Extrait le contenu structuré (paragraphes, titres, italiques, vers de poésie) d'un PDF via pdf.js
   * afin de le recomposer proprement en Calibri 12 uniforme.
   */
  async function extractPdfToBlocks(arrayBuffer, options = {}) {
    if (!global.pdfjsLib) return null;
    const isPoetry = Boolean(options.isPoetry);
    const expectedTitle = String(options.title || '').trim();

    const dataCopy = new Uint8Array(arrayBuffer.slice(0));
    const loadingTask = global.pdfjsLib.getDocument({ data: dataCopy });
    const pdf = await loadingTask.promise;

    const allVisualLines = [];
    const lineSteps = [];
    const lineHeights = [];
    const leftXs = [];
    const rightXs = [];

    try {
      for (let pNum = 1; pNum <= pdf.numPages; pNum++) {
        const page = await pdf.getPage(pNum);
        const viewport = page.getViewport({ scale: 1.0 });
        const tc = await page.getTextContent();
        const styles = tc.styles || {};

        const rawItems = (tc.items || [])
          .filter(it => typeof it.str === 'string' && it.str.length > 0 && Array.isArray(it.transform))
          .map(it => {
            const x = Number(it.transform[4]) || 0;
            const y = Number(it.transform[5]) || 0;
            const h = Math.abs(Number(it.transform[3])) || Math.abs(Number(it.transform[0])) || 12;
            const w = Number(it.width) || 0;
            const fontKey = String(it.fontName || '');
            const st = styles[fontKey] || {};
            const familyStr = `${fontKey} ${st.fontFamily || ''}`.toLowerCase();
            const isItalic = familyStr.includes('italic') || familyStr.includes('oblique');
            const isBold = familyStr.includes('bold') || familyStr.includes('black');
            return { str: it.str, x, y, h, w, isItalic, isBold };
          });

        // Grouper les fragments en lignes visuelles (même coordonnée y ± 3.2 pt)
        const pageLines = [];
        for (const it of rawItems) {
          if (!it.str.trim()) continue;
          let target = null;
          for (const ln of pageLines) {
            if (Math.abs(ln.y - it.y) <= 3.2) {
              target = ln;
              break;
            }
          }
          if (!target) {
            target = { y: it.y, items: [] };
            pageLines.push(target);
          }
          target.items.push(it);
        }

        // Trier du haut vers le bas
        pageLines.sort((a, b) => b.y - a.y);

        const cleanedPageLines = [];
        for (const ln of pageLines) {
          ln.items.sort((a, b) => a.x - b.x);
          let text = '';
          let prevEnd = null;
          let italicChars = 0;
          let boldChars = 0;
          let totalChars = 0;
          let maxH = 0;
          let minX = Infinity;
          let maxX = -Infinity;

          for (const it of ln.items) {
            if (it.x < minX) minX = it.x;
            if (it.x + it.w > maxX) maxX = it.x + it.w;
            if (it.h > maxH) maxH = it.h;

            const trimmedLen = it.str.trim().length;
            totalChars += trimmedLen;
            if (it.isItalic) italicChars += trimmedLen;
            if (it.isBold) boldChars += trimmedLen;

            if (prevEnd !== null) {
              const gap = it.x - prevEnd;
              const needsSpace = gap > Math.max(1.8, it.h * 0.16) && !text.endsWith(' ') && !it.str.startsWith(' ');
              if (needsSpace) text += ' ';
            }
            text += it.str;
            prevEnd = it.x + it.w;
          }

          const finalStr = text.replace(/\s+/g, ' ').trim();
          if (!finalStr) continue;

          // Filtrer d'éventuels numéros de page isolés tout en bas/haut de la page source
          const isIsolatedPageNum = /^\d{1,3}$/.test(finalStr) && (ln.y < 46 || ln.y > viewport.height - 38);
          if (isIsolatedPageNum) continue;

          cleanedPageLines.push({
            pageNum: pNum,
            pageWidth: viewport.width,
            pageHeight: viewport.height,
            y: ln.y,
            minX,
            maxX,
            h: maxH || 12,
            text: finalStr,
            italic: totalChars > 0 && (italicChars / totalChars) > 0.72,
            bold: totalChars > 0 && (boldChars / totalChars) > 0.72
          });
        }

        for (let i = 0; i < cleanedPageLines.length; i++) {
          const cur = cleanedPageLines[i];
          lineHeights.push(cur.h);
          leftXs.push(cur.minX);
          rightXs.push(cur.maxX);
          if (i > 0) {
            const step = cleanedPageLines[i - 1].y - cur.y;
            if (step > 4 && step < 45) lineSteps.push(step);
          }
          allVisualLines.push({
            ...cur,
            gapFromPrev: i > 0 ? (cleanedPageLines[i - 1].y - cur.y) : null,
            isFirstOnPage: i === 0
          });
        }
      }
    } finally {
      await pdf.destroy();
    }

    if (allVisualLines.length === 0) return [];

    // Statistiques typographiques du document source
    const median = (arr, def) => {
      if (!arr.length) return def;
      const s = arr.slice().sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)];
    };
    const percentile = (arr, p, def) => {
      if (!arr.length) return def;
      const s = arr.slice().sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];
    };

    const medStep = median(lineSteps, 15);
    const medH = median(lineHeights, 12);
    const baseLeftX = percentile(leftXs, 0.15, 56);
    const typicalMaxRightX = percentile(rightXs, 0.85, 520);

    // Supprimer la 1re ligne si elle répète déjà le titre du document (puisqu'on ajoute le titre uniformément au-dessus)
    let startIdx = 0;
    const normTitle = normalizeForCompare(expectedTitle);
    if (normTitle.length > 0 && allVisualLines.length > 0) {
      const firstNorm = normalizeForCompare(allVisualLines[0].text);
      if (firstNorm === normTitle || (firstNorm.length <= normTitle.length + 4 && firstNorm.startsWith(normTitle))) {
        startIdx = 1;
      }
    }

    const lines = allVisualLines.slice(startIdx);
    const blocks = [];

    if (isPoetry) {
      // Poésie : préserver la mise en vers, les strophes, et gérer aussi les poèmes en prose
      let currentProsePara = null;
      const flushProse = () => {
        if (currentProsePara) {
          blocks.push(currentProsePara);
          currentProsePara = null;
        }
      };

      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        const prev = i > 0 ? lines[i - 1] : null;
        const isStanzaGap = !ln.isFirstOnPage && ln.gapFromPrev !== null && ln.gapFromPrev > medStep * 1.48;
        const prevWasFullWidth = prev && (prev.maxX >= typicalMaxRightX - 75) && ((prev.maxX - prev.minX) > 310);
        const curStartsLowerOrMid = /^[a-zàâäéèêëîïôöùûüç,.;:!?)]/.test(ln.text);
        const isWrappedProseContinuation = prev && !isStanzaGap && !ln.isFirstOnPage && prevWasFullWidth && curStartsLowerOrMid;

        if (isStanzaGap) {
          flushProse();
          blocks.push({ type: 'paragraph', text: '', bold: false, italic: false, align: 'left', isVerse: true });
        }

        if (isWrappedProseContinuation && currentProsePara) {
          currentProsePara.text = `${currentProsePara.text} ${ln.text}`;
        } else {
          flushProse();
          const isCentered = ln.minX > baseLeftX + 55 && ln.maxX < typicalMaxRightX - 55;
          currentProsePara = {
            type: 'paragraph',
            text: ln.text,
            bold: ln.bold,
            italic: ln.italic,
            align: isCentered ? 'center' : 'left',
            isVerse: true
          };
        }
      }
      flushProse();
      return blocks;
    }

    // Prose (Romans, Nouvelles longues, Nouvelles, Autres, Projets abandonnés)
    let curPara = null;
    const flushPara = () => {
      if (curPara) {
        blocks.push(curPara);
        curPara = null;
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      const prev = i > 0 ? lines[i - 1] : null;

      const isCentered = (ln.minX > baseLeftX + 55) && (ln.maxX < typicalMaxRightX - 55);
      const isHeading = (ln.h >= medH * 1.22 && ln.text.length <= 120) || (ln.bold && isCentered && ln.text.length <= 100);
      const isSeparator = /^[*•·—–\-~#]{2,}$/.test(ln.text.replace(/\s+/g, ''));

      if (isSeparator) {
        flushPara();
        blocks.push({ type: 'paragraph', text: ln.text, bold: false, italic: false, align: 'center' });
        continue;
      }

      if (isHeading) {
        flushPara();
        blocks.push({ type: 'heading', level: 2, text: ln.text, align: isCentered ? 'center' : 'left' });
        continue;
      }

      let startsNewPara = false;
      const prevWasCentered = prev && (prev.minX > baseLeftX + 55) && (prev.maxX < typicalMaxRightX - 55);
      if (!curPara) {
        startsNewPara = true;
      } else if (isCentered || prevWasCentered) {
        startsNewPara = true;
      } else if (/^(?:chapitre\b|prologue\b|épilogue\b|epilogue\b|acte\b|partie\b|sommaire\b|matériel\b|materiel\b)/i.test(ln.text)) {
        startsNewPara = true;
      } else if (!ln.isFirstOnPage && ln.gapFromPrev !== null && ln.gapFromPrev > medStep * 1.38) {
        startsNewPara = true;
      } else if (ln.minX > baseLeftX + 10 && !isCentered) {
        startsNewPara = true;
      } else if (/^(?:—|–|-\s|«)/.test(ln.text)) {
        startsNewPara = true;
      } else if (prev) {
        const prevShort = prev.maxX < typicalMaxRightX - 42;
        const prevTerminal = /[.!?…»":)\]]$/.test(prev.text);
        if (prevShort && prevTerminal) {
          startsNewPara = true;
        }
      }

      if (startsNewPara) {
        flushPara();
        curPara = {
          type: 'paragraph',
          text: ln.text,
          bold: ln.bold,
          italic: ln.italic,
          align: isCentered ? 'center' : 'left'
        };
      } else {
        // Continuer le paragraphe courant
        if (curPara.text.endsWith('-') && !curPara.text.endsWith(' -') && /^[a-zàâäéèêëîïôöùûüç]/.test(ln.text)) {
          curPara.text = curPara.text.slice(0, -1) + ln.text;
        } else {
          curPara.text = `${curPara.text} ${ln.text}`;
        }
      }
    }
    flushPara();
    return blocks;
  }

  /**
   * Parse un fichier .odt en blocs structurés (titres, paragraphes, styles, sauts de page)
   */
  async function parseOdtBufferToBlocks(arrayBuffer, expectedTitle) {
    if (!global.JSZip) throw new Error('JSZip indisponible pour convertir le .odt');
    const zip = await global.JSZip.loadAsync(arrayBuffer);
    const contentFile = zip.file('content.xml');
    if (!contentFile) throw new Error('Archive .odt invalide (content.xml manquant)');

    const stylesMap = {};
    const collectStyles = (doc) => {
      if (!doc) return;
      const nodes = doc.getElementsByTagName('*');
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (el.localName !== 'style') continue;
        const name = el.getAttribute('style:name') || el.getAttribute('name');
        if (!name) continue;
        const info = stylesMap[name] || {};
        const parent = el.getAttribute('style:parent-style-name');
        if (parent) info.parent = parent;
        for (let j = 0; j < el.children.length; j++) {
          const ch = el.children[j];
          if (ch.localName === 'text-properties') {
            const fw = ch.getAttribute('fo:font-weight');
            const fs = ch.getAttribute('fo:font-style');
            if (fw === 'bold' || (fw && parseInt(fw, 10) >= 600)) info.bold = true;
            if (fs === 'italic' || fs === 'oblique') info.italic = true;
          } else if (ch.localName === 'paragraph-properties') {
            const align = ch.getAttribute('fo:text-align');
            const brk = ch.getAttribute('fo:break-before');
            if (align) info.align = align === 'start' ? 'left' : (align === 'end' ? 'right' : align);
            if (brk === 'page') info.pageBreakBefore = true;
          }
        }
        stylesMap[name] = info;
      }
    };

    const stylesFile = zip.file('styles.xml');
    if (stylesFile) {
      try {
        collectStyles(new DOMParser().parseFromString(await stylesFile.async('string'), 'application/xml'));
      } catch (_) {}
    }

    const contentDoc = new DOMParser().parseFromString(await contentFile.async('string'), 'application/xml');
    collectStyles(contentDoc);

    const resolveStyle = (name, depth = 0) => {
      if (!name || !stylesMap[name] || depth > 8) return {};
      const own = stylesMap[name];
      const par = own.parent ? resolveStyle(own.parent, depth + 1) : {};
      return { ...par, ...own };
    };

    const extractText = (node) => {
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.nodeType !== 1) return '';
      const ln = node.localName;
      if (ln === 'line-break') return '\n';
      if (ln === 'tab') return '    ';
      if (ln === 's') {
        const c = parseInt(node.getAttribute('text:c') || '1', 10) || 1;
        return ' '.repeat(Math.min(c, 12));
      }
      if (ln === 'note') {
        const body = Array.from(node.children).find(c => c.localName === 'note-body');
        const txt = body ? (body.textContent || '').trim() : '';
        return txt ? ` [${txt}]` : '';
      }
      let out = '';
      for (let i = 0; i < node.childNodes.length; i++) {
        out += extractText(node.childNodes[i]);
      }
      return out;
    };

    const blocks = [];
    const textRoot = Array.from(contentDoc.getElementsByTagName('*')).find(el => el.localName === 'text');
    const walk = (parent) => {
      if (!parent) return;
      for (let i = 0; i < parent.children.length; i++) {
        const el = parent.children[i];
        const ln = el.localName;
        if (ln === 'h') {
          const level = Math.max(1, Math.min(4, parseInt(el.getAttribute('text:outline-level') || '2', 10) || 2));
          const st = resolveStyle(el.getAttribute('text:style-name'));
          const text = extractText(el).trim();
          if (text) blocks.push({ type: 'heading', level, text, align: st.align || 'left', pageBreakBefore: !!st.pageBreakBefore });
        } else if (ln === 'p') {
          const st = resolveStyle(el.getAttribute('text:style-name'));
          const text = extractText(el).trim();
          blocks.push({
            type: 'paragraph',
            text,
            bold: !!st.bold,
            italic: !!st.italic,
            align: st.align || 'left',
            pageBreakBefore: !!st.pageBreakBefore
          });
        } else if (ln === 'list') {
          const items = Array.from(el.children).filter(c => c.localName === 'list-item');
          for (const li of items) {
            const t = extractText(li).trim();
            if (t) blocks.push({ type: 'paragraph', text: `• ${t}`, bold: false, italic: false, align: 'left' });
          }
        } else if (ln === 'section') {
          walk(el);
        }
      }
    };
    walk(textRoot);

    // Éviter le doublon si le 1er bloc du .odt répète le titre
    const normTitle = normalizeForCompare(expectedTitle);
    while (blocks.length > 0 && !blocks[0].text) blocks.shift();
    if (normTitle && blocks.length > 0 && normalizeForCompare(blocks[0].text) === normTitle) {
      blocks.shift();
    }
    return blocks;
  }

  /**
   * Compose un récit ou un poème uniformément en Calibri 12pt avec son Titre + Date en tête.
   */
  function renderTextBlocksToPages(pdfDoc, fonts, title, metaLine, noteBoxText, blocks) {
    const { rgb } = global.PDFLib;
    const marginX = 64;
    const marginTop = 68;
    const marginBottom = 60;
    const contentW = A4_WIDTH - marginX * 2;
    const startCount = pdfDoc.getPageCount();

    let page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
    let y = A4_HEIGHT - marginTop;

    const ensureSpace = (needed) => {
      if (y - needed < marginBottom) {
        page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
        y = A4_HEIGHT - marginTop;
      }
    };

    // En-tête uniforme : Titre + Date + Filet
    const titleLines = wrapLines(title, fonts.bold, 19, contentW);
    for (const tl of titleLines) {
      const tw = fonts.bold.widthOfTextAtSize(tl, 19);
      page.drawText(tl, {
        x: (A4_WIDTH - tw) / 2,
        y,
        size: 19,
        font: fonts.bold,
        color: rgb(0.08, 0.08, 0.1)
      });
      y -= 24;
    }

    if (metaLine) {
      const safeMeta = sanitizeTextForFont(metaLine, fonts.italic);
      const mw = fonts.italic.widthOfTextAtSize(safeMeta, 10.5);
      page.drawText(safeMeta, {
        x: (A4_WIDTH - mw) / 2,
        y: y + 2,
        size: 10.5,
        font: fonts.italic,
        color: rgb(0.42, 0.42, 0.46)
      });
      y -= 18;
    }

    page.drawLine({
      start: { x: A4_WIDTH / 2 - 48, y: y + 4 },
      end: { x: A4_WIDTH / 2 + 48, y: y + 4 },
      thickness: 0.7,
      color: rgb(0.68, 0.68, 0.72)
    });
    y -= 26;

    // Encadré éventuel (note d'abandon)
    if (noteBoxText && noteBoxText.trim()) {
      const noteLines = wrapLines(`Note : ${noteBoxText.trim()}`, fonts.italic, 11, contentW - 24);
      const boxH = noteLines.length * 15 + 16;
      ensureSpace(boxH + 14);
      page.drawRectangle({
        x: marginX,
        y: y - boxH + 8,
        width: contentW,
        height: boxH,
        color: rgb(0.96, 0.96, 0.97),
        borderColor: rgb(0.82, 0.82, 0.86),
        borderWidth: 0.6
      });
      let ny = y - 6;
      for (const nl of noteLines) {
        page.drawText(nl, {
          x: marginX + 12,
          y: ny,
          size: 11,
          font: fonts.italic,
          color: rgb(0.32, 0.32, 0.36)
        });
        ny -= 15;
      }
      y -= (boxH + 18);
    }

    // Corps uniforme en Calibri 12pt
    let consecutiveEmpty = 0;
    for (const blk of blocks) {
      if (blk.pageBreakBefore && y < A4_HEIGHT - marginTop - 40) {
        page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
        y = A4_HEIGHT - marginTop;
      }

      if (blk.type === 'heading') {
        consecutiveEmpty = 0;
        const hSize = blk.level === 1 ? 15 : 13.5;
        const lineH = hSize * 1.4;
        const lines = wrapLines(blk.text, fonts.bold, hSize, contentW);
        ensureSpace(lines.length * lineH + 16);
        y -= 8;
        for (const ln of lines) {
          let x = marginX;
          if (blk.align === 'center') {
            x = (A4_WIDTH - fonts.bold.widthOfTextAtSize(ln, hSize)) / 2;
          }
          page.drawText(ln, {
            x,
            y,
            size: hSize,
            font: fonts.bold,
            color: rgb(0.1, 0.1, 0.12)
          });
          y -= lineH;
        }
        y -= 5;
      } else {
        if (!blk.text) {
          consecutiveEmpty++;
          if (consecutiveEmpty <= 1) y -= 10;
          continue;
        }
        consecutiveEmpty = 0;
        const font = blk.bold ? fonts.bold : (blk.italic ? fonts.italic : fonts.regular);
        const fSize = BODY_FONT_SIZE;
        const lineH = BODY_LINE_HEIGHT;
        const lines = wrapLines(blk.text, font, fSize, contentW);
        for (const ln of lines) {
          ensureSpace(lineH);
          if (!ln) {
            y -= lineH * 0.6;
            continue;
          }
          let x = marginX;
          if (blk.align === 'center') {
            x = (A4_WIDTH - font.widthOfTextAtSize(ln, fSize)) / 2;
          } else if (blk.align === 'right') {
            x = A4_WIDTH - marginX - font.widthOfTextAtSize(ln, fSize);
          }
          page.drawText(ln, {
            x,
            y,
            size: fSize,
            font,
            color: rgb(0.1, 0.1, 0.12)
          });
          y -= lineH;
        }
        // En poésie : pas d'espace supplémentaire entre deux vers d'une même strophe ; en prose : 6.5 pt entre paragraphes
        if (!blk.isVerse) {
          y -= 6.5;
        }
      }
    }

    return pdfDoc.getPageCount() - startCount;
  }

  /**
   * Dessine la page de couverture de l'anthologie
   */
  function drawCoverPage(pdfDoc, fonts, meta) {
    const { rgb } = global.PDFLib;
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);

    page.drawRectangle({
      x: 38, y: 38, width: A4_WIDTH - 76, height: A4_HEIGHT - 76,
      borderColor: rgb(0.22, 0.22, 0.26), borderWidth: 1.1
    });
    page.drawRectangle({
      x: 44, y: 44, width: A4_WIDTH - 88, height: A4_HEIGHT - 88,
      borderColor: rgb(0.68, 0.68, 0.72), borderWidth: 0.45
    });

    const siteUpper = sanitizeTextForFont((meta.siteTitle || "L'antre du caddrillage").toUpperCase(), fonts.regular);
    const sw = fonts.regular.widthOfTextAtSize(siteUpper, 12.5);
    page.drawText(siteUpper, {
      x: (A4_WIDTH - sw) / 2,
      y: A4_HEIGHT - 165,
      size: 12.5,
      font: fonts.regular,
      color: rgb(0.35, 0.35, 0.4)
    });

    page.drawLine({
      start: { x: A4_WIDTH / 2 - 54, y: A4_HEIGHT - 190 },
      end: { x: A4_WIDTH / 2 + 54, y: A4_HEIGHT - 190 },
      thickness: 0.8,
      color: rgb(0.45, 0.45, 0.5)
    });

    const mainTitle = sanitizeTextForFont('ŒUVRES COMPLÈTES', fonts.bold);
    const mtw = fonts.bold.widthOfTextAtSize(mainTitle, 34);
    page.drawText(mainTitle, {
      x: (A4_WIDTH - mtw) / 2,
      y: A4_HEIGHT / 2 + 62,
      size: 34,
      font: fonts.bold,
      color: rgb(0.06, 0.06, 0.08)
    });

    const taglineLines = wrapLines(
      meta.siteTagline || "Recueil intégral d'écrits, fictions et poésies",
      fonts.italic,
      14,
      A4_WIDTH - 160
    );
    let ty = A4_HEIGHT / 2 + 22;
    for (const tl of taglineLines) {
      const tlw = fonts.italic.widthOfTextAtSize(tl, 14);
      page.drawText(tl, {
        x: (A4_WIDTH - tlw) / 2,
        y: ty,
        size: 14,
        font: fonts.italic,
        color: rgb(0.36, 0.36, 0.42)
      });
      ty -= 20;
    }

    page.drawLine({
      start: { x: A4_WIDTH / 2 - 70, y: ty - 14 },
      end: { x: A4_WIDTH / 2 + 70, y: ty - 14 },
      thickness: 0.6,
      color: rgb(0.68, 0.68, 0.72)
    });

    const sectionsLabel = meta.sectionNames.join('  ·  ');
    const secLines = wrapLines(sectionsLabel, fonts.regular, 11, A4_WIDTH - 160);
    let sy = ty - 42;
    for (const sl of secLines) {
      const slw = fonts.regular.widthOfTextAtSize(sl, 11);
      page.drawText(sl, {
        x: (A4_WIDTH - slw) / 2,
        y: sy,
        size: 11,
        font: fonts.regular,
        color: rgb(0.4, 0.4, 0.45)
      });
      sy -= 16;
    }

    const footer1 = sanitizeTextForFont(`Édition anthologique du ${meta.editionDate}`, fonts.italic);
    const f1w = fonts.italic.widthOfTextAtSize(footer1, 11.5);
    page.drawText(footer1, {
      x: (A4_WIDTH - f1w) / 2,
      y: 118,
      size: 11.5,
      font: fonts.italic,
      color: rgb(0.35, 0.35, 0.4)
    });

    const footer2 = sanitizeTextForFont(
      `${meta.totalWorks} ${meta.totalWorks > 1 ? 'œuvres rassemblées' : 'œuvre rassemblée'}  •  Ordre chronologique`,
      fonts.regular
    );
    const f2w = fonts.regular.widthOfTextAtSize(footer2, 10.5);
    page.drawText(footer2, {
      x: (A4_WIDTH - f2w) / 2,
      y: 96,
      size: 10.5,
      font: fonts.regular,
      color: rgb(0.48, 0.48, 0.52)
    });
  }

  /**
   * Dessine une page intercalaire de section
   */
  function drawSectionDividerPage(pdfDoc, fonts, romanNum, title, itemCount, dateRangeLabel) {
    const { rgb } = global.PDFLib;
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);

    const rom = sanitizeTextForFont(romanNum, fonts.regular);
    const rw = fonts.regular.widthOfTextAtSize(rom, 18);
    page.drawText(rom, {
      x: (A4_WIDTH - rw) / 2,
      y: A4_HEIGHT / 2 + 64,
      size: 18,
      font: fonts.regular,
      color: rgb(0.45, 0.45, 0.5)
    });

    page.drawLine({
      start: { x: A4_WIDTH / 2 - 36, y: A4_HEIGHT / 2 + 44 },
      end: { x: A4_WIDTH / 2 + 36, y: A4_HEIGHT / 2 + 44 },
      thickness: 0.7,
      color: rgb(0.65, 0.65, 0.7)
    });

    const upTitle = sanitizeTextForFont(title.toUpperCase(), fonts.bold);
    const tSize = upTitle.length > 22 ? 23 : 27;
    const tw = fonts.bold.widthOfTextAtSize(upTitle, tSize);
    page.drawText(upTitle, {
      x: (A4_WIDTH - tw) / 2,
      y: A4_HEIGHT / 2 + 2,
      size: tSize,
      font: fonts.bold,
      color: rgb(0.08, 0.08, 0.1)
    });

    const subParts = [`${itemCount} ${itemCount > 1 ? 'textes' : 'texte'}`];
    if (dateRangeLabel) subParts.push(dateRangeLabel);
    const sub = sanitizeTextForFont(subParts.join('  —  '), fonts.italic);
    const subw = fonts.italic.widthOfTextAtSize(sub, 12);
    page.drawText(sub, {
      x: (A4_WIDTH - subw) / 2,
      y: A4_HEIGHT / 2 - 32,
      size: 12,
      font: fonts.italic,
      color: rgb(0.42, 0.42, 0.48)
    });

    return page;
  }

  /**
   * Ajoute une annotation de lien interne cliquable dans le PDF
   */
  function addInternalPageLink(pdfDoc, sourcePage, targetPageRef, rect) {
    try {
      const { PDFName, PDFArray, PDFNumber } = global.PDFLib;
      const context = pdfDoc.context;
      const destArray = PDFArray.withContext(context);
      destArray.push(targetPageRef);
      destArray.push(PDFName.of('Fit'));

      const borderArray = PDFArray.withContext(context);
      borderArray.push(PDFNumber.of(0));
      borderArray.push(PDFNumber.of(0));
      borderArray.push(PDFNumber.of(0));

      const rectArray = PDFArray.withContext(context);
      rectArray.push(PDFNumber.of(rect.x));
      rectArray.push(PDFNumber.of(rect.y));
      rectArray.push(PDFNumber.of(rect.x + rect.width));
      rectArray.push(PDFNumber.of(rect.y + rect.height));

      const linkDict = context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: rectArray,
        Border: borderArray,
        Dest: destArray
      });
      const linkRef = context.register(linkDict);

      let annots = sourcePage.node.lookup(PDFName.of('Annots'));
      if (!annots || !(annots instanceof PDFArray)) {
        annots = PDFArray.withContext(context);
        sourcePage.node.set(PDFName.of('Annots'), annots);
      }
      annots.push(linkRef);
    } catch (_) {}
  }

  /**
   * Crée les signets PDF (/Outlines) cliquables dans Aperçu / Acrobat
   */
  function buildPdfOutlines(pdfDoc, outlineTree) {
    try {
      const { PDFName, PDFArray, PDFHexString, PDFNumber } = global.PDFLib;
      const context = pdfDoc.context;
      const pages = pdfDoc.getPages();
      if (!outlineTree || outlineTree.length === 0) return;

      const rootRef = context.nextRef();
      const topRefs = [];
      let totalVisibleCount = 0;

      for (const sec of outlineTree) {
        const secRef = context.nextRef();
        const secPage = pages[sec.pageIndex];
        if (!secPage) continue;

        const childRefs = [];
        for (const ch of (sec.children || [])) {
          const chPage = pages[ch.pageIndex];
          if (!chPage) continue;
          childRefs.push({ ref: context.nextRef(), title: ch.title, pageRef: chPage.ref });
        }

        for (let i = 0; i < childRefs.length; i++) {
          const item = childRefs[i];
          const dest = PDFArray.withContext(context);
          dest.push(item.pageRef);
          dest.push(PDFName.of('Fit'));
          const dictObj = {
            Title: PDFHexString.fromText(item.title),
            Parent: secRef,
            Dest: dest
          };
          if (i > 0) dictObj.Prev = childRefs[i - 1].ref;
          if (i < childRefs.length - 1) dictObj.Next = childRefs[i + 1].ref;
          context.assign(item.ref, context.obj(dictObj));
        }

        topRefs.push({ ref: secRef, title: sec.title, pageRef: secPage.ref, childRefs });
        totalVisibleCount += 1 + childRefs.length;
      }

      if (topRefs.length === 0) return;

      for (let i = 0; i < topRefs.length; i++) {
        const sec = topRefs[i];
        const dest = PDFArray.withContext(context);
        dest.push(sec.pageRef);
        dest.push(PDFName.of('Fit'));
        const dictObj = {
          Title: PDFHexString.fromText(sec.title),
          Parent: rootRef,
          Dest: dest
        };
        if (i > 0) dictObj.Prev = topRefs[i - 1].ref;
        if (i < topRefs.length - 1) dictObj.Next = topRefs[i + 1].ref;
        if (sec.childRefs.length > 0) {
          dictObj.First = sec.childRefs[0].ref;
          dictObj.Last = sec.childRefs[sec.childRefs.length - 1].ref;
          dictObj.Count = PDFNumber.of(sec.childRefs.length);
        }
        context.assign(sec.ref, context.obj(dictObj));
      }

      const rootDict = context.obj({
        Type: PDFName.of('Outlines'),
        First: topRefs[0].ref,
        Last: topRefs[topRefs.length - 1].ref,
        Count: PDFNumber.of(totalVisibleCount)
      });
      context.assign(rootRef, rootDict);
      pdfDoc.catalog.set(PDFName.of('Outlines'), rootRef);
      pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
    } catch (e) {
      console.warn('Construction des signets PDF ignorée :', e);
    }
  }

  /**
   * Récupère un Blob PDF pour une fiction interactive (ex: Mille et une raisons de ne jamais écrire)
   */
  async function resolveInteractivePdfBlob(writing, helpers) {
    const apps = helpers.getWritingAppReleases ? (helpers.getWritingAppReleases(writing) || {}) : {};
    const candidates = [];
    if (apps.pdfBookUrl) candidates.push(apps.pdfBookUrl);
    if (String(writing.id) === '1793364349676' || /mille|pelfort/i.test(writing.title || '')) {
      if (!candidates.includes('Mille_et_une_raisons_de_ne_jamais_ecrire.pdf')) {
        candidates.push('Mille_et_une_raisons_de_ne_jamais_ecrire.pdf');
      }
    }

    for (const url of candidates) {
      if (!url) continue;
      if (helpers.dbGetCachedFile) {
        try {
          const cached = await helpers.dbGetCachedFile(url);
          if (cached && cached.size > 0) return cached;
        } catch (_) {}
      }
      try {
        const resp = await fetch(url);
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob && blob.size > 0) {
            if (helpers.dbSaveCachedFile) {
              helpers.dbSaveCachedFile(url, blob, { writingId: String(writing.id) });
            }
            return blob;
          }
        }
      } catch (e) {
        console.warn('Impossible de récupérer le PDF interactif :', url, e);
      }
    }
    return null;
  }

  /**
   * Point d'entrée principal : génère le recueil complet dynamique en Uint8Array
   */
  async function generateCompleteWorksPdf(options = {}) {
    if (!global.PDFLib) {
      throw new Error('La bibliothèque pdf-lib est introuvable (libs/pdf-lib.min.js).');
    }

    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    const helpers = options.helpers || {};
    const writings = Array.isArray(options.writings) ? options.writings : [];
    const settings = options.settings || {};

    onProgress('Tri et préparation du catalogue…');

    // 1. Classer les écrits dans les sections (exclut Atelier et sites HTML)
    const buckets = new Map();
    for (const def of SECTION_DEFS) buckets.set(def.key, []);

    for (const w of writings) {
      if (!w) continue;
      const isAbandoned = helpers.isWritingAbandoned ? Boolean(helpers.isWritingAbandoned(w)) : Boolean(w.isAbandoned);
      const isWorkshop = !isAbandoned && (helpers.isWritingInWorkshop ? Boolean(helpers.isWritingInWorkshop(w)) : Boolean(w.isWorkshop));
      if (isWorkshop) continue;

      const isHtmlZip = helpers.isHtmlSiteZipDocument ? Boolean(helpers.isHtmlSiteZipDocument(w)) : false;
      const isHtml = helpers.isHtmlDocument ? Boolean(helpers.isHtmlDocument(w)) : false;
      if (w.category !== 'fiction-interactive' && (isHtmlZip || isHtml)) continue;

      if (isAbandoned) buckets.get('abandoned').push(w);
      else if (buckets.has(w.category)) buckets.get(w.category).push(w);
      else buckets.get('autre').push(w);
    }

    // 2. Tri anthologique (du plus ancien au plus récent)
    const activeSections = [];
    for (const def of SECTION_DEFS) {
      const list = buckets.get(def.key) || [];
      if (list.length === 0) continue;

      list.sort((a, b) => {
        let dateA = a.displayDate;
        let dateB = b.displayDate;
        if (helpers.getWritingDrafts && a.category !== 'poesie' && a.category !== 'fiction-interactive') {
          const da = helpers.getWritingDrafts(a);
          if (da && da[0] && da[0].date) dateA = da[0].date;
        }
        if (helpers.getWritingDrafts && b.category !== 'poesie' && b.category !== 'fiction-interactive') {
          const db = helpers.getWritingDrafts(b);
          if (db && db[0] && db[0].date) dateB = db[0].date;
        }
        const tsA = parseFrenchDateToTimestamp(dateA, a.createdAt);
        const tsB = parseFrenchDateToTimestamp(dateB, b.createdAt);
        if (tsA !== tsB) return tsA - tsB;
        return String(a.title || '').localeCompare(String(b.title || ''), 'fr');
      });

      activeSections.push({
        key: def.key,
        title: def.title,
        romanNum: toRoman(activeSections.length + 1),
        items: list
      });
    }

    const totalWorks = activeSections.reduce((acc, s) => acc + s.items.length, 0);
    if (totalWorks === 0) {
      throw new Error('Aucun écrit éligible à inclure dans le recueil.');
    }

    // 3. Initialiser le PDF final & charger Calibri (Carlito)
    const { PDFDocument, rgb } = global.PDFLib;
    const pdfDoc = await PDFDocument.create();
    const siteTitle = settings.siteTitle || "L'antre du caddrillage";
    const siteTagline = settings.siteTagline || "Recueil d'écrits, fictions et pensées littéraires";
    const editionDate = new Date().toLocaleDateString('fr-FR', {
      day: 'numeric', month: 'long', year: 'numeric'
    });

    pdfDoc.setTitle(`${siteTitle} — Œuvres complètes`);
    pdfDoc.setAuthor(siteTitle);
    pdfDoc.setSubject('Anthologie complète générée dynamiquement (Calibri 12)');
    pdfDoc.setCreationDate(new Date());

    onProgress('Chargement de la police Calibri…');
    const fonts = await loadAnthologyFonts(pdfDoc);

    // 4. Page de couverture
    drawCoverPage(pdfDoc, fonts, {
      siteTitle,
      siteTagline,
      editionDate,
      totalWorks,
      sectionNames: activeSections.map(s => s.title)
    });

    const outlineTree = [];
    outlineTree.push({ title: 'Couverture', pageIndex: 0, children: [] });

    // 5. Avant-propos
    const aboutText = String(settings.aboutText || '').trim();
    if (aboutText) {
      const aboutStartIdx = pdfDoc.getPageCount();
      const aboutBlocks = aboutText.split(/\n{2,}/).map(p => ({
        type: 'paragraph',
        text: p.trim(),
        bold: false,
        italic: false,
        align: 'left'
      }));
      renderTextBlocksToPages(pdfDoc, fonts, 'Avant-propos', siteTitle, '', aboutBlocks);
      outlineTree.push({ title: 'Avant-propos', pageIndex: aboutStartIdx, children: [] });
    }

    // 6. Réserver les pages exactes du Sommaire (avec protection anti-orphelin)
    const tocEntriesPlan = [];
    for (const sec of activeSections) {
      tocEntriesPlan.push({ kind: 'section', section: sec });
      for (const w of sec.items) {
        tocEntriesPlan.push({ kind: 'item', section: sec, writing: w });
      }
    }

    const estimateTocPages = () => {
      let pagesNeeded = 1;
      let y = A4_HEIGHT - 122;
      for (const row of tocEntriesPlan) {
        const needed = row.kind === 'section' ? 54 : 17.5;
        if (y - needed < 64) {
          pagesNeeded++;
          y = A4_HEIGHT - 108;
        }
        y -= (row.kind === 'section' ? 30 : 17);
      }
      return pagesNeeded;
    };

    const tocStartIdx = pdfDoc.getPageCount();
    const tocPageCount = estimateTocPages();
    const tocPages = [];
    for (let i = 0; i < tocPageCount; i++) {
      tocPages.push(pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]));
    }
    outlineTree.push({ title: 'Sommaire', pageIndex: tocStartIdx, children: [] });

    // 7. Composition de toutes les sections
    const sectionStartPages = new Map();
    const itemStartPages = new Map();
    const includedItemIds = new Set();
    const skippedItems = [];
    let processedCount = 0;

    for (const sec of activeSections) {
      const secStartIdx = pdfDoc.getPageCount();
      sectionStartPages.set(sec.key, secStartIdx);

      const years = sec.items
        .map(w => {
          const m = String(w.displayDate || '').match(/(19\d{2}|20\d{2})/);
          return m ? parseInt(m[1], 10) : null;
        })
        .filter(Boolean);
      let dateRange = '';
      if (years.length > 0) {
        const minY = Math.min(...years);
        const maxY = Math.max(...years);
        dateRange = minY === maxY ? String(minY) : `${minY} — ${maxY}`;
      }

      drawSectionDividerPage(pdfDoc, fonts, sec.romanNum, sec.title, sec.items.length, dateRange);
      const secOutline = {
        title: `${sec.romanNum}. ${sec.title}`,
        pageIndex: secStartIdx,
        children: []
      };

      for (const w of sec.items) {
        processedCount++;
        const shortTitle = (w.title || 'Sans titre').slice(0, 42);
        onProgress(`Mise en page (${processedCount}/${totalWorks}) : ${shortTitle}…`);
        await new Promise(r => setTimeout(r, 0));

        const itemPageStart = pdfDoc.getPageCount();
        let addedPages = 0;

        try {
          if (w.category === 'fiction-interactive') {
            // Fiction interactive : reprendre directement le PDF original tel quel
            const bookBlob = await resolveInteractivePdfBlob(w, helpers);
            if (bookBlob) {
              const buf = await bookBlob.arrayBuffer();
              const srcPdf = await PDFDocument.load(buf, { ignoreEncryption: true });
              const pageIndices = srcPdf.getPageIndices();
              for (let start = 0; start < pageIndices.length; start += 50) {
                const slice = pageIndices.slice(start, start + 50);
                const copied = await pdfDoc.copyPages(srcPdf, slice);
                for (const cp of copied) pdfDoc.addPage(cp);
                addedPages += copied.length;
                if (pageIndices.length > 60) {
                  onProgress(`Assemblage (${processedCount}/${totalWorks}) : ${shortTitle} (${Math.min(start + 50, pageIndices.length)}/${pageIndices.length} p.)…`);
                  await new Promise(r => setTimeout(r, 0));
                }
              }
            } else {
              skippedItems.push(`${w.title} (PDF non trouvé)`);
            }
          } else {
            // Dernier jet pour les récits en prose à jets multiples
            let activeDraft = null;
            if (helpers.isProseDraftEligible && helpers.isProseDraftEligible(w) && helpers.getWritingDrafts) {
              const drafts = helpers.getWritingDrafts(w);
              if (drafts && drafts.length > 0) {
                activeDraft = drafts[drafts.length - 1];
              }
            }

            const blob = helpers.resolveDocumentBlob
              ? await helpers.resolveDocumentBlob(w, activeDraft)
              : (w.pdfBlob || null);

            const isOdt = helpers.isOdtDocument
              ? Boolean(helpers.isOdtDocument(w, activeDraft))
              : String((activeDraft && activeDraft.pdfFileName) || w.pdfFileName || '').toLowerCase().endsWith('.odt');

            const abNote = (sec.key === 'abandoned' && helpers.getWritingAbandonedNote)
              ? helpers.getWritingAbandonedNote(w)
              : '';
            const metaParts = [];
            if (w.displayDate) metaParts.push(w.displayDate);
            if (sec.key === 'abandoned') metaParts.push('Projet abandonné');
            const metaLine = metaParts.join('  •  ');

            if (blob && isOdt) {
              const buf = await blob.arrayBuffer();
              const blocks = await parseOdtBufferToBlocks(buf, w.title || '');
              addedPages = renderTextBlocksToPages(pdfDoc, fonts, w.title || 'Sans titre', metaLine, abNote, blocks);
            } else if (blob) {
              // Extraction texte structuré depuis PDF -> recomposition uniforme Calibri 12 + Titre en tête !
              const buf = await blob.arrayBuffer();
              const blocks = await extractPdfToBlocks(buf, {
                isPoetry: w.category === 'poesie',
                title: w.title || ''
              });

              if (blocks && blocks.length > 0) {
                addedPages = renderTextBlocksToPages(pdfDoc, fonts, w.title || 'Sans titre', metaLine, abNote, blocks);
              } else {
                // Fallback si le PDF est purement scanné / image sans couche texte (ou si pdf.js indisponible)
                const srcPdf = await PDFDocument.load(buf, { ignoreEncryption: true });
                const copied = await pdfDoc.copyPages(srcPdf, srcPdf.getPageIndices());
                for (const cp of copied) pdfDoc.addPage(cp);
                addedPages = copied.length;
              }
            } else if (w.category === 'poesie' && (w.poetryText || w.summary)) {
              const blocks = String(w.poetryText || w.summary).split('\n').map(l => ({
                type: 'paragraph',
                text: l.trimEnd(),
                bold: false,
                italic: false,
                align: 'left',
                isVerse: true
              }));
              addedPages = renderTextBlocksToPages(pdfDoc, fonts, w.title || 'Sans titre', metaLine, '', blocks);
            } else {
              skippedItems.push(`${w.title} (fichier indisponible)`);
            }
          }
        } catch (err) {
          console.warn(`Erreur lors de l'intégration de "${w.title}" :`, err);
          skippedItems.push(`${w.title} (erreur lecture)`);
        }

        if (addedPages > 0) {
          itemStartPages.set(String(w.id), itemPageStart);
          includedItemIds.add(String(w.id));
          secOutline.children.push({
            title: w.title || 'Sans titre',
            pageIndex: itemPageStart
          });
        }
      }

      outlineTree.push(secOutline);
    }

    // 8. Remplir le Sommaire avec vrais numéros de page + liens internes cliquables
    onProgress('Génération du sommaire paginé et des signets…');
    const allPages = pdfDoc.getPages();
    const tocMarginX = 62;
    const tocRightX = A4_WIDTH - tocMarginX;

    let tocIdx = 0;
    let tocPage = tocPages[0];
    let ty = A4_HEIGHT - 122;

    const drawTocHeader = (p, continued) => {
      const hdr = sanitizeTextForFont(continued ? 'SOMMAIRE (SUITE)' : 'SOMMAIRE', fonts.bold);
      const hw = fonts.bold.widthOfTextAtSize(hdr, continued ? 14 : 20);
      p.drawText(hdr, {
        x: (A4_WIDTH - hw) / 2,
        y: A4_HEIGHT - 70,
        size: continued ? 14 : 20,
        font: fonts.bold,
        color: rgb(0.08, 0.08, 0.1)
      });
      p.drawLine({
        start: { x: tocMarginX, y: A4_HEIGHT - (continued ? 84 : 92) },
        end: { x: tocRightX, y: A4_HEIGHT - (continued ? 84 : 92) },
        thickness: 0.7,
        color: rgb(0.65, 0.65, 0.7)
      });
    };

    drawTocHeader(tocPage, false);

    for (const row of tocEntriesPlan) {
      const needed = row.kind === 'section' ? 54 : 17.5;
      if (ty - needed < 62) {
        tocIdx++;
        if (tocIdx < tocPages.length) {
          tocPage = tocPages[tocIdx];
          drawTocHeader(tocPage, true);
          ty = A4_HEIGHT - 108;
        } else {
          break;
        }
      }

      if (row.kind === 'section') {
        const sec = row.section;
        const pIdx = sectionStartPages.get(sec.key);
        const pageNumStr = pIdx !== undefined ? String(pIdx + 1) : '';
        ty -= 10;
        const secLabel = sanitizeTextForFont(`${sec.romanNum}.  ${sec.title.toUpperCase()}`, fonts.bold);
        tocPage.drawText(secLabel, {
          x: tocMarginX,
          y: ty,
          size: 11.2,
          font: fonts.bold,
          color: rgb(0.1, 0.1, 0.14)
        });
        if (pageNumStr) {
          const nw = fonts.bold.widthOfTextAtSize(pageNumStr, 10.5);
          tocPage.drawText(pageNumStr, {
            x: tocRightX - nw,
            y: ty,
            size: 10.5,
            font: fonts.bold,
            color: rgb(0.25, 0.25, 0.3)
          });
          if (allPages[pIdx]) {
            addInternalPageLink(pdfDoc, tocPage, allPages[pIdx].ref, {
              x: tocMarginX, y: ty - 3, width: tocRightX - tocMarginX, height: 15
            });
          }
        }
        ty -= 20;
      } else {
        const w = row.writing;
        if (!includedItemIds.has(String(w.id))) continue;
        const pIdx = itemStartPages.get(String(w.id));
        const pageNumStr = pIdx !== undefined ? String(pIdx + 1) : '';
        const dateSuffix = w.displayDate ? ` (${w.displayDate})` : '';
        const numW = fonts.regular.widthOfTextAtSize(pageNumStr, 10);
        const maxTitleW = (tocRightX - tocMarginX - 12) - numW - 34;

        const titleDisplay = truncateToWidth(`${w.title || 'Sans titre'}${dateSuffix}`, fonts.regular, 10.5, maxTitleW);
        const titleW = fonts.regular.widthOfTextAtSize(titleDisplay, 10.5);

        tocPage.drawText(titleDisplay, {
          x: tocMarginX + 12,
          y: ty,
          size: 10.5,
          font: fonts.regular,
          color: rgb(0.16, 0.16, 0.2)
        });

        const dotsStart = tocMarginX + 12 + titleW + 6;
        const dotsEnd = tocRightX - numW - 8;
        if (dotsEnd > dotsStart + 8) {
          let dx = dotsStart;
          while (dx < dotsEnd) {
            tocPage.drawText('.', {
              x: dx, y: ty, size: 9.5, font: fonts.regular, color: rgb(0.68, 0.68, 0.72)
            });
            dx += 5.5;
          }
        }

        tocPage.drawText(pageNumStr, {
          x: tocRightX - numW,
          y: ty,
          size: 10,
          font: fonts.regular,
          color: rgb(0.28, 0.28, 0.34)
        });

        if (pIdx !== undefined && allPages[pIdx]) {
          addInternalPageLink(pdfDoc, tocPage, allPages[pIdx].ref, {
            x: tocMarginX + 10, y: ty - 3, width: tocRightX - tocMarginX - 10, height: 14
          });
        }
        ty -= 17;
      }
    }

    // 9. Numérotation globale en pied de page (hors couverture page 1)
    onProgress('Numérotation globale des pages…');
    const finalPages = pdfDoc.getPages();
    const totalPageCount = finalPages.length;
    for (let i = 1; i < totalPageCount; i++) {
      const p = finalPages[i];
      const { width: pw } = p.getSize();
      const label = `${i + 1}`;
      const lw = fonts.regular.widthOfTextAtSize(label, 9.5);
      p.drawText(label, {
        x: (pw - lw) / 2,
        y: 16,
        size: 9.5,
        font: fonts.regular,
        color: rgb(0.45, 0.45, 0.5)
      });
    }

    // 10. Signets PDF
    buildPdfOutlines(pdfDoc, outlineTree);

    onProgress('Finalisation du fichier PDF…');
    await new Promise(r => setTimeout(r, 0));
    const pdfBytes = await pdfDoc.save({ useObjectStreams: true });

    return {
      pdfBytes,
      totalWorks: includedItemIds.size,
      totalPages: totalPageCount,
      sectionCount: activeSections.length,
      skippedItems
    };
  }

  global.AntreCompleteWorksPdf = {
    generate: generateCompleteWorksPdf
  };
})(window);
