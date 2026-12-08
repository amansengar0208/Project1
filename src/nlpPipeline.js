/**
 * Document Upload, Text Extraction, Cleaning, Segmentation & NLP MCQ Generation Pipeline
 * Implements Figure 5.5 and Figure 5.6 from Section 5.5 of the Gyaan-Setu specification.
 */

const zlib = require('zlib');

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB (TC-04)

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.txt', '.md']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'application/octet-stream'
]);

const OSS_DISTRACTOR_POOL = [
  'Eliminates the need for a formal sampling frame across administrative regions.',
  'Replaces probability-based selection with convenience-based field enumeration.',
  'Ensures every cluster maintains identical physical boundaries regardless of population size.',
  'Aggregates raw household schedules without metadata validation or consistency checks.',
  'Bypasses variance estimation by assuming zero non-response across all strata.',
  'Restricts survey dissemination strictly to unstandardized local spreadsheets.',
  'Substitutes seasonal adjustment models with uncalibrated arithmetic averages.',
  'Removes respondent confidentiality safeguards prior to microdata anonymization.',
  'Prioritizes ad-hoc manual tabulation over SDMX-compliant data exchange schemas.',
  'Applies uniform weighting factors without accounting for unequal selection probabilities.',
  'Omits frame coverage verification before deploying field investigators.',
  'Treats preliminary provisional estimates as audited final national accounts.'
];

/**
 * Pure-Node PDF text extractor supporting uncompressed text blocks and FlateDecode streams.
 */
function extractTextFromPdfBuffer(buffer) {
  const header = buffer.slice(0, 8).toString('latin1');
  if (!header.startsWith('%PDF-')) {
    throw new Error('Corrupt or invalid PDF signature: file does not begin with %PDF- header.');
  }

  const raw = buffer.toString('latin1');
  const textChunks = [];

  // Extract and decompress stream blocks
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    const dict = match[1];
    const streamData = match[2];
    let decoded = streamData;

    if (/\/FlateDecode\b/.test(dict)) {
      try {
        const compressedBuf = Buffer.from(streamData, 'latin1');
        decoded = zlib.inflateSync(compressedBuf).toString('latin1');
      } catch {
        // Skip unreadable compressed stream
        continue;
      }
    }

    const extracted = extractPdfTextOperators(decoded);
    if (extracted) {
      textChunks.push(extracted);
    }
  }

  // Also scan raw content for uncompressed BT..ET blocks outside matched stream pattern
  if (textChunks.length === 0) {
    const direct = extractPdfTextOperators(raw);
    if (direct) textChunks.push(direct);
  }

  return textChunks.join('\n');
}

function unescapePdfString(str) {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractPdfTextOperators(content) {
  const pieces = [];
  const btEtRegex = /BT([\s\S]*?)ET/g;
  let block;
  while ((block = btEtRegex.exec(content)) !== null) {
    const body = block[1];
    // Match (...) Tj or [(...)] TJ
    const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let m;
    while ((m = tjRegex.exec(body)) !== null) {
      pieces.push(unescapePdfString(m[1]));
    }
    const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
    let arr;
    while ((arr = tjArrayRegex.exec(body)) !== null) {
      const innerStrRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let inner;
      const lineParts = [];
      while ((inner = innerStrRegex.exec(arr[1])) !== null) {
        lineParts.push(unescapePdfString(inner[1]));
      }
      if (lineParts.length) pieces.push(lineParts.join(''));
    }
    pieces.push('\n');
  }
  return pieces.join(' ').replace(/[ \t]+\n/g, '\n');
}

/**
 * Step 1-4: Validation Gate, Text Extraction, and Cleaning (Figure 5.5)
 */
function validateAndExtractMaterial({ fileName, mimeType, contentBase64, rawText }) {
  const safeName = String(fileName || 'uploaded_manual.txt').trim();
  const extMatch = safeName.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '';

  if (!ALLOWED_EXTENSIONS.has(ext) && !rawText) {
    return {
      ok: false,
      error: `Unsupported file type "${ext || 'unknown'}". Only text-based .pdf, .txt, or .md files under 10 MB are accepted.`
    };
  }

  if (mimeType && !ALLOWED_MIMES.has(mimeType) && !mimeType.startsWith('text/')) {
    return {
      ok: false,
      error: `Rejected MIME type "${mimeType}". Please upload a valid PDF or UTF-8 text learning manual.`
    };
  }

  let extracted = '';
  let fileType = ext === '.pdf' ? 'PDF' : 'TEXT';

  if (rawText && typeof rawText === 'string') {
    const byteSize = Buffer.byteLength(rawText, 'utf8');
    if (byteSize > MAX_FILE_BYTES) {
      return { ok: false, error: 'Document exceeds the 10 MB maximum upload limit.' };
    }
    extracted = rawText;
  } else if (contentBase64 && typeof contentBase64 === 'string') {
    const cleanB64 = contentBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanB64, 'base64');
    if (buffer.length === 0) {
      return { ok: false, error: 'Uploaded file is empty.' };
    }
    if (buffer.length > MAX_FILE_BYTES) {
      return { ok: false, error: 'Uploaded file exceeds the 10 MB maximum size limit (TC-04).' };
    }

    if (ext === '.pdf' || mimeType === 'application/pdf') {
      fileType = 'PDF';
      try {
        extracted = extractTextFromPdfBuffer(buffer);
      } catch (err) {
        return { ok: false, error: err.message };
      }
    } else {
      fileType = 'TEXT';
      extracted = buffer.toString('utf8');
    }
  } else {
    return { ok: false, error: 'No document content provided.' };
  }

  // Clean noise, page numbers, headers/footers
  const cleaned = cleanExtractedText(extracted);

  // Machine-readable text check (Figure 5.5)
  const alphaWords = cleaned.match(/[A-Za-z]{3,}/g) || [];
  if (cleaned.length < 80 || alphaWords.length < 12) {
    return {
      ok: false,
      error:
        'Low or no machine-readable text detected. Scanned/image-only PDFs or corrupt files cannot be processed without OCR preprocessing.'
    };
  }

  const segments = segmentTopicalPassages(cleaned);
  const concepts = extractKeyConcepts(cleaned);

  return {
    ok: true,
    fileName: safeName,
    fileType,
    cleanedText: cleaned,
    segments,
    concepts,
    summary: cleaned.slice(0, 280) + (cleaned.length > 280 ? '...' : ''),
    stats: {
      characters: cleaned.length,
      words: cleaned.split(/\s+/).filter(Boolean).length,
      passages: segments.length,
      conceptsExtracted: concepts.length
    }
  };
}

function cleanExtractedText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/^\s*(page\s*\d+(\s*of\s*\d+)?|\d+)\s*$/gim, '')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function segmentTopicalPassages(cleanedText) {
  const rawParas = cleanedText
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, ' ').trim())
    .filter((p) => p.length >= 40);

  if (rawParas.length > 0) return rawParas;

  // Fallback sentence grouping
  const sentences = cleanedText.match(/[^.!?]+[.!?]+/g) || [cleanedText];
  const chunks = [];
  for (let i = 0; i < sentences.length; i += 3) {
    const chunk = sentences.slice(i, i + 3).join(' ').trim();
    if (chunk.length >= 30) chunks.push(chunk);
  }
  return chunks;
}

function extractKeyConcepts(cleanedText) {
  const sentences = cleanedText
    .replace(/\n+/g, ' ')
    .match(/[^.!?]+[.!?]+/g) || [];

  const concepts = new Set();
  const defRegex = /\b([A-Z][a-zA-Z0-9\-\s]{2,40}|[a-z][a-zA-Z\-]{3,28}(?:\s+[a-z][a-zA-Z\-]{2,20}){0,3})\s+(?:is defined as|is|refers to|denotes|means|comprises)\b/g;

  for (const s of sentences) {
    let m;
    while ((m = defRegex.exec(s)) !== null) {
      const term = m[1].trim().replace(/^(The|A|An|In)\s+/i, '');
      if (term.length >= 4 && term.split(' ').length <= 5) {
        concepts.add(term);
      }
    }
  }

  // Fallback capitalized / domain phrases
  if (concepts.size < 4) {
    const caps = cleanedText.match(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){0,2}\b/g) || [];
    for (const c of caps) {
      if (c.length >= 5) concepts.add(c);
      if (concepts.size >= 12) break;
    }
  }

  return Array.from(concepts).slice(0, 15);
}

/**
 * Deterministic shuffle helper seeded by index so MCQ options distribute across A/B/C/D.
 */
function rotateOptions(correct, distractors, seed) {
  const unique = [correct];
  for (const d of distractors) {
    if (d && !unique.some((u) => u.toLowerCase() === d.toLowerCase())) {
      unique.push(d);
    }
    if (unique.length === 4) break;
  }
  let poolIdx = 0;
  while (unique.length < 4 && poolIdx < OSS_DISTRACTOR_POOL.length) {
    const candidate = OSS_DISTRACTOR_POOL[(poolIdx + seed) % OSS_DISTRACTOR_POOL.length];
    if (!unique.some((u) => u.toLowerCase() === candidate.toLowerCase())) {
      unique.push(candidate);
    }
    poolIdx++;
  }

  const letters = ['A', 'B', 'C', 'D'];
  const correctPos = seed % 4;
  const arranged = new Array(4);
  arranged[correctPos] = unique[0];
  let dIdx = 1;
  for (let i = 0; i < 4; i++) {
    if (i !== correctPos) {
      arranged[i] = unique[dIdx++];
    }
  }

  return {
    option_a: arranged[0],
    option_b: arranged[1],
    option_c: arranged[2],
    option_d: arranged[3],
    correct_option: letters[correctPos]
  };
}

function normalizeClause(text) {
  const clean = text.trim().replace(/\s+/g, ' ').replace(/[.;:,]+$/, '');
  return clean.charAt(0).toUpperCase() + clean.slice(1) + '.';
}

/**
 * Step 5: Automated Quiz & MCQ Synthesis (Figure 5.6)
 */
function generateMCQsFromText({
  cleanedText,
  questionCount = 5,
  difficultyLevel = 'Intermediate',
  topicFilter = ''
}) {
  const targetCount = Math.max(1, Math.min(15, Number(questionCount) || 5));
  const sentences = (cleanedText.replace(/\n+/g, ' ').match(/[^.!?]+[.!?]+/g) || [])
    .map((s) => s.trim())
    .filter((s) => s.length >= 45 && s.length <= 420);

  if (sentences.length === 0) {
    return [];
  }

  // Prioritize sentences matching topicFilter if provided
  const orderedSentences = topicFilter
    ? [
        ...sentences.filter((s) => s.toLowerCase().includes(topicFilter.toLowerCase())),
        ...sentences.filter((s) => !s.toLowerCase().includes(topicFilter.toLowerCase()))
      ]
    : sentences;

  const candidates = [];
  const otherStatements = [];

  for (const s of orderedSentences) {
    // Pattern 1: "to <purpose>"
    const purposeMatch = s.match(/^(?:In\s+([^,]+),\s+)?(.+?)\s+(?:in order to|to)\s+((?:reduce|improve|ensure|prevent|enable|validate|standardize|measure|maintain|identify|eliminate|lower|increase)[^.]+)\.?$/i);
    if (purposeMatch) {
      const subject = (purposeMatch[1] || purposeMatch[2]).trim();
      const shortSubj = subject.length > 90 ? subject.slice(0, 90).replace(/\s+\S*$/, '') : subject;
      const stem =
        difficultyLevel === 'Foundational'
          ? `According to the training manual, what is the primary purpose of ${shortSubj.charAt(0).toLowerCase() + shortSubj.slice(1)}?`
          : `What is the primary methodological objective of ${shortSubj.charAt(0).toLowerCase() + shortSubj.slice(1)}?`;
      const correct = normalizeClause(`To ${purposeMatch[3]}`);
      candidates.push({ stem, correct, source: s });
      otherStatements.push(correct);
      continue;
    }

    // Pattern 2: Definition "X is/refers to/denotes Y"
    const defMatch = s.match(/^(.{4,70}?)\s+(?:is defined as|refers to|denotes|means|is)\s+([^.]{20,220})\.?$/i);
    if (defMatch && !/^(It|This|That|These|There|They)\b/i.test(defMatch[1].trim())) {
      const term = defMatch[1].trim().replace(/^(The|A|An)\s+/i, '');
      const predicate = normalizeClause(defMatch[2]);
      const stem =
        difficultyLevel === 'Advanced'
          ? `Which technical specification accurately characterizes "${term}" in the context of official statistical practice?`
          : `Which of the following best defines "${term}" as described in the uploaded material?`;
      candidates.push({ stem, correct: predicate, source: s });
      otherStatements.push(predicate);
      continue;
    }

    // Pattern 3: Action / Rule "X ensures / requires / validates / enables Y"
    const ruleMatch = s.match(/^(.{5,80}?)\s+(ensures|requires|validates|enables|prevents|reduces|standardizes|supports)\s+([^.]{15,200})\.?$/i);
    if (ruleMatch && !/^(It|This|That|These)\b/i.test(ruleMatch[1].trim())) {
      const subject = ruleMatch[1].trim();
      const verb = ruleMatch[2].toLowerCase();
      const obj = normalizeClause(`${verb.charAt(0).toUpperCase() + verb.slice(1)} ${ruleMatch[3]}`);
      const stem = `In the statistical workflow described, what key function does ${subject} perform?`;
      candidates.push({ stem, correct: obj, source: s });
      otherStatements.push(obj);
      continue;
    }

    // Pattern 4: General factual assertion fallback
    const words = s.split(/\s+/);
    if (words.length >= 10) {
      const cleanStmt = normalizeClause(s);
      const topicWords = s.match(/\b[A-Za-z][a-zA-Z\-]{4,}\b/g) || ['the statistical procedure'];
      const anchor = topicWords.slice(0, 3).join(' ');
      const stem = `Which statement accurately reflects the source guideline regarding "${anchor}"?`;
      candidates.push({ stem, correct: cleanStmt, source: s });
      otherStatements.push(cleanStmt);
    }
  }

  // Assemble MCQs and enforce Figure 5.6 Structural & Quality Gate
  const mcqs = [];
  const usedStems = new Set();

  for (let i = 0; i < candidates.length && mcqs.length < targetCount; i++) {
    const c = candidates[i];
    if (usedStems.has(c.stem.toLowerCase())) continue;

    // Pick plausible distractors from other extracted statements + OSS pool
    const localDistractors = otherStatements.filter(
      (stmt) => stmt !== c.correct && stmt.length >= 20 && stmt.length <= 200
    );
    const poolSlice = [
      ...localDistractors.slice(0, 2),
      OSS_DISTRACTOR_POOL[i % OSS_DISTRACTOR_POOL.length],
      OSS_DISTRACTOR_POOL[(i + 3) % OSS_DISTRACTOR_POOL.length],
      OSS_DISTRACTOR_POOL[(i + 7) % OSS_DISTRACTOR_POOL.length]
    ];

    const opts = rotateOptions(c.correct, poolSlice, i + 1);

    // Structural & Quality Check: 4 distinct options & valid key
    const optionValues = [opts.option_a, opts.option_b, opts.option_c, opts.option_d];
    const distinctCount = new Set(optionValues.map((o) => o.toLowerCase())).size;
    if (distinctCount < 4 || c.stem.length < 20) continue;

    usedStems.add(c.stem.toLowerCase());
    mcqs.push({
      question_stem: c.stem,
      ...opts,
      difficulty_level: difficultyLevel,
      explanation: `Correct Answer: Option ${opts.correct_option}. Source reference: "${c.source}"`
    });
  }

  return mcqs;
}

module.exports = {
  validateAndExtractMaterial,
  generateMCQsFromText
};
