/**
 * Gyaan-Setu Application & API Orchestration Layer
 * Pure Node.js HTTP server implementing REST APIs, RBAC, Competency Gap Scoring,
 * iGOT Karmayogi Recommendation Mapping, and Document-to-MCQ Generation.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { readDb, writeDb, hashPassword } = require('./src/store');
const { computeCompetencyGaps, recommendIGOTCourses } = require('./src/gapEngine');
const { validateAndExtractMaterial, generateMCQsFromText } = require('./src/nlpPipeline');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const SAMPLES_DIR = path.join(__dirname, 'samples');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload exceeds maximum allowed size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Malformed JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function sanitizeUser(user) {
  const { password_hash, ...safe } = user;
  return safe;
}

function getEffectiveDomainsForUser(db, user) {
  const overrides = db.roleBenchmarks[user.role_title] || {};
  return db.domains.map((dom) => {
    const ov = overrides[dom.competency_id];
    return ov
      ? { ...dom, benchmark_score: ov.benchmark_score, weight: ov.weight }
      : { ...dom };
  });
}

function resolveUserFromRequest(req, db, urlObj) {
  const headerId = req.headers['x-user-id'];
  const queryId = urlObj.searchParams.get('userId');
  const userId = headerId || queryId || 'u_analyst';
  return db.users.find((u) => u.user_id === userId) || null;
}

function buildDashboardPayload(db, user) {
  const effectiveDomains = getEffectiveDomainsForUser(db, user);
  const gapSummary = computeCompetencyGaps(effectiveDomains, user.observed_scores);
  const recommendedCourses = recommendIGOTCourses(
    gapSummary.domainGaps,
    db.courses,
    user.completed_courses || []
  );

  const completedCourses = db.courses.filter((c) =>
    (user.completed_courses || []).includes(c.course_id)
  );

  const userHistory = db.assessmentResults
    .filter((r) => r.user_id === user.user_id)
    .sort((a, b) => new Date(a.completed_at) - new Date(b.completed_at));

  const quizzesWithCounts = db.quizzes
    .map((q) => {
      const dom = db.domains.find((d) => d.competency_id === q.competency_id);
      const mat = db.materials.find((m) => m.material_id === q.material_id);
      return {
        ...q,
        domain_name: dom ? dom.domain_name : 'General OSS',
        source_file: mat ? mat.file_name : 'Uploaded Document'
      };
    })
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  return {
    user: sanitizeUser(user),
    availableRoles: Object.keys(db.roleBenchmarks),
    gapSummary,
    recommendedCourses,
    completedCourses,
    materials: db.materials.slice().sort((a, b) => new Date(b.upload_timestamp) - new Date(a.upload_timestamp)),
    quizzes: quizzesWithCounts,
    assessmentResults: userHistory
  };
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method.toUpperCase();
  const db = readDb();

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { status: 'ok', service: 'Gyaan-Setu', timestamp: new Date().toISOString() });
  }

  if (method === 'GET' && pathname === '/api/profiles') {
    return sendJson(res, 200, {
      profiles: db.users.map(sanitizeUser),
      roles: Object.keys(db.roleBenchmarks)
    });
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = db.users.find((u) => u.email.toLowerCase() === email);
    if (!user || user.password_hash !== hashPassword(password)) {
      return sendJson(res, 401, { error: 'Invalid credentials.' });
    }
    const token = crypto.randomBytes(16).toString('hex');
    return sendJson(res, 200, { token, user: sanitizeUser(user) });
  }

  const user = resolveUserFromRequest(req, db, urlObj);
  if (!user) {
    return sendJson(res, 401, { error: 'Unknown or unauthorized user profile.' });
  }

  if (method === 'GET' && pathname === '/api/dashboard') {
    return sendJson(res, 200, buildDashboardPayload(db, user));
  }

  if (method === 'POST' && pathname === '/api/role') {
    const body = await readJsonBody(req);
    const newRole = String(body.role_title || '').trim();
    if (!db.roleBenchmarks[newRole]) {
      return sendJson(res, 400, { error: 'Invalid statistical role selected.' });
    }
    if (newRole === 'Training Admin' && user.access_role !== 'admin') {
      return sendJson(res, 403, { error: 'RBAC Denied: Only authorized Training Admins may assume admin privileges.' });
    }
    user.role_title = newRole;
    writeDb(db);
    return sendJson(res, 200, buildDashboardPayload(db, user));
  }

  if (method === 'GET' && pathname === '/api/diagnostic') {
    const questions = db.diagnosticBank.map((q) => {
      const dom = db.domains.find((d) => d.competency_id === q.competency_id);
      return {
        diag_id: q.diag_id,
        competency_id: q.competency_id,
        domain_name: dom ? dom.domain_name : q.competency_id,
        question: q.question,
        options: q.options
      };
    });
    return sendJson(res, 200, {
      questions,
      currentScores: user.observed_scores,
      domains: getEffectiveDomainsForUser(db, user)
    });
  }

  if (method === 'POST' && pathname === '/api/diagnostic/submit') {
    const body = await readJsonBody(req);
    const answers = body.answers || {};
    const selfRatings = body.selfRatings || null;

    if (selfRatings && typeof selfRatings === 'object') {
      for (const dom of db.domains) {
        if (selfRatings[dom.competency_id] !== undefined) {
          const val = Number(selfRatings[dom.competency_id]);
          if (!Number.isNaN(val)) {
            user.observed_scores[dom.competency_id] = Math.max(0, Math.min(1, Math.round(val * 100) / 100));
          }
        }
      }
    } else {
      let correctCount = 0;
      for (const item of db.diagnosticBank) {
        const chosen = answers[item.diag_id];
        if (chosen !== undefined && chosen !== null) {
          const isCorrect = Number(chosen) === item.correct_index;
          if (isCorrect) correctCount++;
          const prev = Number(user.observed_scores[item.competency_id] ?? 0.5);
          const next = isCorrect ? Math.min(0.95, prev + 0.1) : Math.max(0.35, prev - 0.08);
          user.observed_scores[item.competency_id] = Math.round(next * 100) / 100;
        }
      }
      const dash = buildDashboardPayload(db, user);
      db.assessmentResults.push({
        result_id: `res_${Date.now()}`,
        user_id: user.user_id,
        quiz_id: 'diagnostic_baseline',
        quiz_title: 'Role Competency Diagnostic Evaluation',
        competency_id: 'all',
        score_obtained: correctCount,
        max_score: db.diagnosticBank.length,
        accuracy_pct: Math.round((correctCount / db.diagnosticBank.length) * 1000) / 10,
        readiness_snapshot: dash.gapSummary.sReadiness,
        completed_at: new Date().toISOString()
      });
    }

    writeDb(db);
    return sendJson(res, 200, buildDashboardPayload(db, user));
  }

  if (method === 'POST' && pathname === '/api/courses/complete') {
    const body = await readJsonBody(req);
    const courseId = String(body.course_id || '').trim();
    const course = db.courses.find((c) => c.course_id === courseId);
    if (!course) {
      return sendJson(res, 404, { error: 'iGOT course not found.' });
    }
    user.completed_courses = user.completed_courses || [];
    if (!user.completed_courses.includes(courseId)) {
      user.completed_courses.push(courseId);
      const prev = Number(user.observed_scores[course.competency_id] ?? 0.5);
      user.observed_scores[course.competency_id] = Math.min(0.96, Math.round((prev + 0.14) * 100) / 100);
    }
    writeDb(db);
    return sendJson(res, 200, buildDashboardPayload(db, user));
  }

  if (method === 'GET' && pathname === '/api/samples') {
    const files = fs.existsSync(SAMPLES_DIR)
      ? fs.readdirSync(SAMPLES_DIR).filter((f) => f.endsWith('.txt') || f.endsWith('.pdf'))
      : [];
    return sendJson(res, 200, { samples: files });
  }

  if (method === 'GET' && pathname.startsWith('/api/samples/')) {
    const fileName = path.basename(pathname.replace('/api/samples/', ''));
    const fullPath = path.join(SAMPLES_DIR, fileName);
    if (!fs.existsSync(fullPath)) {
      return sendJson(res, 404, { error: 'Sample manual not found.' });
    }
    const content = fs.readFileSync(fullPath);
    return sendJson(res, 200, {
      fileName,
      mimeType: fileName.endsWith('.pdf') ? 'application/pdf' : 'text/plain',
      contentBase64: content.toString('base64')
    });
  }

  if (method === 'POST' && pathname === '/api/materials/generate') {
    const body = await readJsonBody(req);
    const extraction = validateAndExtractMaterial({
      fileName: body.fileName,
      mimeType: body.mimeType,
      contentBase64: body.contentBase64,
      rawText: body.rawText
    });

    if (!extraction.ok) {
      return sendJson(res, 400, { error: extraction.error });
    }

    const difficulty = ['Foundational', 'Intermediate', 'Advanced'].includes(body.difficultyLevel)
      ? body.difficultyLevel
      : 'Intermediate';
    const requestedCount = Math.max(1, Math.min(15, Number(body.questionCount) || 5));
    const competencyId = db.domains.some((d) => d.competency_id === body.competencyId)
      ? body.competencyId
      : 'dom_sampling';

    const mcqs = generateMCQsFromText({
      cleanedText: extraction.cleanedText,
      questionCount: requestedCount,
      difficultyLevel: difficulty,
      topicFilter: body.topicFilter || ''
    });

    if (mcqs.length === 0) {
      return sendJson(res, 400, {
        error: 'Could not extract sufficient structured concepts to synthesize valid MCQs from this document.'
      });
    }

    const materialId = `mat_${Date.now()}`;
    const quizId = `quiz_${Date.now()}`;

    const materialRecord = {
      material_id: materialId,
      uploaded_by: user.user_id,
      file_name: extraction.fileName,
      file_type: extraction.fileType,
      competency_id: competencyId,
      extracted_text_summary: extraction.summary,
      upload_timestamp: new Date().toISOString()
    };

    const quizTitle =
      String(body.quizTitle || '').trim() ||
      `${extraction.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')} (${difficulty})`;

    const quizRecord = {
      quiz_id: quizId,
      material_id: materialId,
      competency_id: competencyId,
      quiz_title: quizTitle,
      difficulty_level: difficulty,
      total_questions: mcqs.length,
      status: 'Published',
      created_at: new Date().toISOString()
    };

    const mcqRecords = mcqs.map((m, idx) => ({
      question_id: `q_${Date.now()}_${idx + 1}`,
      quiz_id: quizId,
      question_stem: m.question_stem,
      option_a: m.option_a,
      option_b: m.option_b,
      option_c: m.option_c,
      option_d: m.option_d,
      correct_option: m.correct_option,
      explanation: m.explanation
    }));

    db.materials.push(materialRecord);
    db.quizzes.push(quizRecord);
    db.mcqItems.push(...mcqRecords);
    writeDb(db);

    return sendJson(res, 201, {
      material: materialRecord,
      extractionStats: extraction.stats,
      concepts: extraction.concepts,
      segmentsPreview: extraction.segments.slice(0, 3),
      quiz: quizRecord,
      items: mcqRecords
    });
  }

  if (method === 'GET' && pathname.startsWith('/api/quizzes/')) {
    const parts = pathname.split('/').filter(Boolean);
    const quizId = parts[2];
    const quiz = db.quizzes.find((q) => q.quiz_id === quizId);
    if (!quiz) return sendJson(res, 404, { error: 'Quiz not found.' });
    const items = db.mcqItems.filter((i) => i.quiz_id === quizId);
    const dom = db.domains.find((d) => d.competency_id === quiz.competency_id);
    return sendJson(res, 200, {
      quiz: { ...quiz, domain_name: dom ? dom.domain_name : 'General OSS' },
      items
    });
  }

  if (method === 'PUT' && pathname.match(/^\/api\/quizzes\/[^/]+\/items\/[^/]+$/)) {
    const parts = pathname.split('/').filter(Boolean);
    const quizId = parts[2];
    const questionId = parts[4];
    const item = db.mcqItems.find((i) => i.quiz_id === quizId && i.question_id === questionId);
    if (!item) return sendJson(res, 404, { error: 'MCQ item not found.' });

    const body = await readJsonBody(req);
    if (body.question_stem) item.question_stem = String(body.question_stem).trim();
    if (body.option_a) item.option_a = String(body.option_a).trim();
    if (body.option_b) item.option_b = String(body.option_b).trim();
    if (body.option_c) item.option_c = String(body.option_c).trim();
    if (body.option_d) item.option_d = String(body.option_d).trim();
    if (['A', 'B', 'C', 'D'].includes(body.correct_option)) item.correct_option = body.correct_option;
    if (body.explanation) item.explanation = String(body.explanation).trim();

    writeDb(db);
    return sendJson(res, 200, { item });
  }

  if (method === 'POST' && pathname.match(/^\/api\/quizzes\/[^/]+\/submit$/)) {
    const parts = pathname.split('/').filter(Boolean);
    const quizId = parts[2];
    const quiz = db.quizzes.find((q) => q.quiz_id === quizId);
    if (!quiz) return sendJson(res, 404, { error: 'Quiz not found.' });

    const items = db.mcqItems.filter((i) => i.quiz_id === quizId);
    const body = await readJsonBody(req);
    const answers = body.answers || {};

    let scoreObtained = 0;
    const review = items.map((item) => {
      const selected = String(answers[item.question_id] || '').toUpperCase();
      const isCorrect = selected === item.correct_option;
      if (isCorrect) scoreObtained++;
      return {
        question_id: item.question_id,
        question_stem: item.question_stem,
        selected_option: selected || null,
        correct_option: item.correct_option,
        is_correct: isCorrect,
        explanation: item.explanation
      };
    });

    const maxScore = items.length;
    const accuracyPct = maxScore > 0 ? Math.round((scoreObtained / maxScore) * 1000) / 10 : 0;

    const quizRatio = maxScore > 0 ? scoreObtained / maxScore : 0.5;
    const prevScore = Number(user.observed_scores[quiz.competency_id] ?? 0.5);
    const updatedDomainScore = Math.max(
      0.1,
      Math.min(0.98, Math.round((prevScore * 0.65 + quizRatio * 0.35) * 100) / 100)
    );
    user.observed_scores[quiz.competency_id] = updatedDomainScore;

    const preDash = buildDashboardPayload(db, user);

    const resultRecord = {
      result_id: `res_${Date.now()}`,
      user_id: user.user_id,
      quiz_id: quizId,
      quiz_title: quiz.quiz_title,
      competency_id: quiz.competency_id,
      score_obtained: scoreObtained,
      max_score: maxScore,
      accuracy_pct: accuracyPct,
      readiness_snapshot: preDash.gapSummary.sReadiness,
      completed_at: new Date().toISOString()
    };

    db.assessmentResults.push(resultRecord);
    writeDb(db);

    const updatedDash = buildDashboardPayload(db, user);

    return sendJson(res, 200, {
      result: resultRecord,
      review,
      updatedDomainScore,
      dashboard: updatedDash
    });
  }

  if (pathname.startsWith('/api/admin/')) {
    if (user.access_role !== 'admin') {
      return sendJson(res, 403, {
        error: 'Forbidden (RBAC): Administrative privileges required for cohort analytics and benchmark management.'
      });
    }

    if (method === 'GET' && pathname === '/api/admin/cohort') {
      const cohort = db.users
        .filter((u) => u.access_role !== 'admin')
        .map((learner) => {
          const domains = getEffectiveDomainsForUser(db, learner);
          const gaps = computeCompetencyGaps(domains, learner.observed_scores);
          const attempts = db.assessmentResults.filter((r) => r.user_id === learner.user_id).length;
          return {
            user_id: learner.user_id,
            full_name: learner.full_name,
            employee_or_roll_id: learner.employee_or_roll_id,
            role_title: learner.role_title,
            department: learner.department,
            sReadiness: gaps.sReadiness,
            gOverall: gaps.gOverall,
            priorityGapCount: gaps.priorityGapCount,
            topGapDomain: gaps.domainGaps[0]?.gap_value > 0 ? gaps.domainGaps[0].domain_name : 'None',
            attempts
          };
        });

      return sendJson(res, 200, {
        cohort,
        roleBenchmarks: db.roleBenchmarks,
        domains: db.domains
      });
    }

    if (method === 'POST' && pathname === '/api/admin/benchmarks') {
      const body = await readJsonBody(req);
      const { role_title, competency_id, benchmark_score, weight } = body;
      if (!db.roleBenchmarks[role_title] || !db.roleBenchmarks[role_title][competency_id]) {
        return sendJson(res, 400, { error: 'Invalid role or competency domain specified.' });
      }
      const reqScore = Math.max(0.1, Math.min(1.0, Number(benchmark_score)));
      const wVal = Math.max(0.1, Math.min(3.0, Number(weight)));
      db.roleBenchmarks[role_title][competency_id] = {
        benchmark_score: Math.round(reqScore * 100) / 100,
        weight: Math.round(wVal * 100) / 100
      };
      writeDb(db);
      return sendJson(res, 200, {
        message: 'Role competency benchmark updated.',
        roleBenchmarks: db.roleBenchmarks
      });
    }
  }

  return sendJson(res, 404, { error: 'API route not found.' });
}

function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safeRel);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (urlObj.pathname.startsWith('/api/')) {
        await handleApi(req, res, urlObj);
      } else {
        serveStatic(req, res, urlObj);
      }
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, () => {
    console.log(`Gyaan-Setu server running at http://localhost:${PORT}`);
  });
}

module.exports = { createServer };
