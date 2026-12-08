/**
 * Verification Suite for Gyaan-Setu (Table 6.2 Test Cases TC-01 through TC-06)
 * Also generates samples/National_Statistical_Standards_Sample.pdf for PDF upload testing.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { createServer } = require('../server');
const { computeCompetencyGaps } = require('../src/gapEngine');
const { createInitialData, DB_PATH } = require('../src/store');

function buildSamplePdfBuffer() {
  const lines = [
    'OFFICIAL STATISTICAL STANDARDS AND SAMPLING GUIDELINES',
    'In stratified random sampling, the target population is partitioned into mutually exclusive homogeneous strata prior to drawing independent random samples from each stratum to reduce sampling variance.',
    'SDMX is an international technical standard that standardizes statistical data structures, code lists, and metadata exchange across agencies.',
    'Computer-Assisted Personal Interviewing (CAPI) is a digital survey method that enforces real-time range and consistency validation checks during field data capture.',
    'Statistical disclosure control refers to anonymization safeguards applied prior to releasing household microdata to protect respondent confidentiality.',
    'Imputation is a systematic statistical technique used to assign plausible values for missing or inconsistent survey items.'
  ];

  const streamContent =
    'BT\n/F1 11 Tf\n50 750 Td\n16 TL\n' +
    lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join('\n') +
    '\nET';

  const compressed = zlib.deflateSync(Buffer.from(streamContent, 'latin1'));

  const objects = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n'
  );
  objects.push(
    Buffer.concat([
      Buffer.from(`4 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      compressed,
      Buffer.from('\nendstream\nendobj\n', 'latin1')
    ])
  );
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets = [0];
  let pos = chunks[0].length;

  for (const obj of objects) {
    offsets.push(pos);
    const buf = Buffer.isBuffer(obj) ? obj : Buffer.from(obj, 'latin1');
    chunks.push(buf);
    pos += buf.length;
  }

  const xrefPos = pos;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'latin1'));

  return Buffer.concat(chunks);
}

async function runTests() {
  const pdfPath = path.join(__dirname, '..', 'samples', 'National_Statistical_Standards_Sample.pdf');
  const pdfBuffer = buildSamplePdfBuffer();
  fs.writeFileSync(pdfPath, pdfBuffer);

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(createInitialData(), null, 2), 'utf8');

  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // TC-01: User Auth & RBAC
    const learnerDash = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { 'x-user-id': 'u_analyst' }
    });
    assert.strictEqual(learnerDash.status, 200, 'TC-01: Valid learner should access dashboard');

    const forbiddenAdmin = await fetch(`${baseUrl}/api/admin/cohort`, {
      headers: { 'x-user-id': 'u_analyst' }
    });
    assert.strictEqual(forbiddenAdmin.status, 403, 'TC-01: Unauthorized learner blocked from admin route');

    const allowedAdmin = await fetch(`${baseUrl}/api/admin/cohort`, {
      headers: { 'x-user-id': 'u_admin' }
    });
    assert.strictEqual(allowedAdmin.status, 200, 'TC-01: Training Admin should access cohort route');
    console.log('PASS TC-01: User Auth & RBAC');

    // TC-02: Deterministic Gap Calculation
    const gapTest = computeCompetencyGaps(
      [{ competency_id: 'd1', domain_name: 'Sampling', benchmark_score: 0.80, weight: 1.0 }],
      { d1: 0.55 }
    );
    assert.strictEqual(gapTest.domainGaps[0].gap_value, 0.25, 'TC-02: Exact gap G_i = 0.25');

    const analystPayload = await learnerDash.json();
    assert.strictEqual(analystPayload.gapSummary.sReadiness, 84.2, 'TC-02: Analyst Readiness matches Figure 7.1 (84.2)');
    assert.strictEqual(analystPayload.gapSummary.gOverall, 0.158, 'TC-02: Analyst G_overall matches Figure 7.1 (0.158)');
    console.log('PASS TC-02: Competency Gap Calculation');

    // TC-03: Course Matching
    assert.strictEqual(
      analystPayload.recommendedCourses[0].domain_name,
      'Metadata Standards',
      'TC-03: Top recommended course matches largest weighted gap (Metadata Standards)'
    );
    console.log('PASS TC-03: Course Matching');

    // TC-04: PDF Upload Validation (valid PDF vs invalid executable/corrupt)
    const badUpload = await fetch(`${baseUrl}/api/materials/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'u_analyst' },
      body: JSON.stringify({
        fileName: 'malware.exe',
        mimeType: 'application/octet-stream',
        contentBase64: Buffer.from('MZ...').toString('base64')
      })
    });
    assert.strictEqual(badUpload.status, 400, 'TC-04: Unsupported executable file rejected');

    // TC-04 & TC-05: Valid PDF Upload + 5 Intermediate MCQ Synthesis
    const pdfUploadRes = await fetch(`${baseUrl}/api/materials/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'u_analyst' },
      body: JSON.stringify({
        fileName: 'National_Statistical_Standards_Sample.pdf',
        mimeType: 'application/pdf',
        contentBase64: pdfBuffer.toString('base64'),
        competencyId: 'dom_sampling',
        difficultyLevel: 'Intermediate',
        questionCount: 5
      })
    });
    assert.strictEqual(pdfUploadRes.status, 201, 'TC-04: Valid PDF parsed and accepted');
    const pdfData = await pdfUploadRes.json();
    assert.strictEqual(pdfData.items.length, 5, 'TC-05: Produced 5 well-formed MCQs');
    for (const item of pdfData.items) {
      const opts = new Set([item.option_a, item.option_b, item.option_c, item.option_d]);
      assert.strictEqual(opts.size, 4, 'TC-05: Each MCQ must have 4 distinct options');
      assert.ok(['A', 'B', 'C', 'D'].includes(item.correct_option), 'TC-05: Verified answer key present');
    }
    console.log('PASS TC-04 & TC-05: PDF Upload Validation & MCQ Synthesis');

    // TC-06: Progress Logging & Readiness Trend Update
    const answers = {};
    for (const item of pdfData.items) {
      answers[item.question_id] = item.correct_option;
    }
    const submitRes = await fetch(`${baseUrl}/api/quizzes/${pdfData.quiz.quiz_id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'u_analyst' },
      body: JSON.stringify({ answers })
    });
    assert.strictEqual(submitRes.status, 200, 'TC-06: Quiz submission succeeded');
    const submitData = await submitRes.json();
    assert.strictEqual(submitData.result.score_obtained, 5, 'TC-06: Auto-graded 5/5');
    assert.ok(submitData.dashboard.assessmentResults.length >= 3, 'TC-06: AssessmentResult persisted');
    console.log('PASS TC-06: Progress Logging & Readiness Update');

    fs.writeFileSync(DB_PATH, JSON.stringify(createInitialData(), null, 2), 'utf8');
    console.log('ALL VERIFICATION CHECKS PASSED (TC-01 to TC-06)');
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    server.close();
  }
}

runTests().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
