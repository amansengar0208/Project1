/**
 * Gyaan-Setu Presentation Layer Controller
 * Connects the 7-view workflow to the Node.js REST API.
 */

const state = {
  userId: 'u_analyst',
  profiles: [],
  dashboard: null,
  diagnostic: null,
  activeQuiz: null,
  lastGeneratedQuizId: null,
  uploadedFilePayload: null,
  adminData: null
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const el = $('toastBanner');
  el.textContent = message;
  el.className = `toast ${type}`;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.className = 'toast hidden';
  }, 5000);
}

async function apiFetch(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'x-user-id': state.userId,
    ...(options.headers || {})
  };
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function switchView(viewName) {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  if (viewName === 'admin') {
    loadAdminView();
  }
}

async function init() {
  bindEvents();
  const profileData = await apiFetch('/api/profiles');
  state.profiles = profileData.profiles;
  renderProfileSelect();
  await Promise.all([refreshDashboard(), loadDiagnostic(), loadSamples()]);
}

function bindEvents() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('profileSelect').addEventListener('change', async (e) => {
    state.userId = e.target.value;
    state.activeQuiz = null;
    $('quizResultContainer').classList.add('hidden');
    await Promise.all([refreshDashboard(), loadDiagnostic()]);
    if (document.querySelector('#view-admin.active')) {
      loadAdminView();
    }
    showToast(`Switched active profile to ${state.dashboard.user.full_name} (${state.dashboard.user.role_title}).`);
  });

  $('saveRoleBtn').addEventListener('click', async () => {
    const role_title = $('roleSelect').value;
    try {
      const updated = await apiFetch('/api/role', {
        method: 'POST',
        body: JSON.stringify({ role_title })
      });
      state.dashboard = updated;
      renderAll();
      await loadDiagnostic();
      showToast(`Statistical role updated to ${role_title}. Competency benchmarks refreshed.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('diagnosticForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const answers = {};
    const formData = new FormData(e.target);
    for (const [k, v] of formData.entries()) {
      answers[k] = Number(v);
    }
    try {
      state.dashboard = await apiFetch('/api/diagnostic/submit', {
        method: 'POST',
        body: JSON.stringify({ answers })
      });
      renderAll();
      showToast('Diagnostic evaluation scored. Competency gaps & iGOT recommendations updated.', 'success');
      switchView('gaps');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('materialFile').addEventListener('change', handleFilePick);
  $('uploadForm').addEventListener('submit', handleGenerateMcqs);
  $('attemptGeneratedBtn').addEventListener('click', async () => {
    if (!state.lastGeneratedQuizId) return;
    await openQuiz(state.lastGeneratedQuizId);
    switchView('quiz');
  });

  $('quizSelect').addEventListener('change', async (e) => {
    if (e.target.value) await openQuiz(e.target.value);
  });

  $('adminRoleSelect').addEventListener('change', renderAdminBenchmarks);
}

function renderProfileSelect() {
  const sel = $('profileSelect');
  sel.innerHTML = state.profiles
    .map(
      (p) =>
        `<option value="${escapeHtml(p.user_id)}" ${p.user_id === state.userId ? 'selected' : ''}>${escapeHtml(
          p.full_name
        )} (${escapeHtml(p.role_title)})</option>`
    )
    .join('');
}

async function refreshDashboard() {
  state.dashboard = await apiFetch('/api/dashboard');
  renderAll();
}

function renderAll() {
  const d = state.dashboard;
  if (!d) return;

  $('roleBadge').textContent = d.user.role_title;
  $('kpiReadiness').textContent = `${d.gapSummary.sReadiness} / 100`;
  $('kpiRoleMeta').textContent = `Role: ${d.user.role_title} • G_overall: ${d.gapSummary.gOverall}`;
  $('kpiGaps').textContent = `${d.gapSummary.priorityGapCount} Domains`;
  const topGap = d.gapSummary.domainGaps.find((g) => g.gap_value > 0);
  $('kpiTopGap').textContent = topGap
    ? `Top Deficit: ${topGap.domain_name} (${topGap.gap_value.toFixed(2)})`
    : 'All role benchmarks met';
  $('kpiCourses').textContent = `${d.recommendedCourses.length} Recommended`;

  renderRoleSelectorAndBenchmarks();
  renderGapSection();
  renderIgotSection();
  renderUploadDomainOptions();
  renderQuizSelect();
  renderAnalyticsSection();
}

function renderRoleSelectorAndBenchmarks() {
  const d = state.dashboard;
  const roleSel = $('roleSelect');
  const selectableRoles = d.availableRoles.filter(
    (r) => r !== 'Training Admin' || d.user.access_role === 'admin'
  );
  roleSel.innerHTML = selectableRoles
    .map(
      (r) =>
        `<option value="${escapeHtml(r)}" ${r === d.user.role_title ? 'selected' : ''}>${escapeHtml(r)}</option>`
    )
    .join('');

  $('roleBenchmarksPreview').innerHTML = d.gapSummary.domainGaps
    .map(
      (g) =>
        `<span class="chip"><strong>${escapeHtml(g.domain_name)}</strong>: Target ${g.c_req.toFixed(
          2
        )} | Weight ${g.weight.toFixed(2)}</span>`
    )
    .join('');
}

async function loadDiagnostic() {
  state.diagnostic = await apiFetch('/api/diagnostic');
  const form = $('diagnosticForm');
  form.innerHTML = state.diagnostic.questions
    .map(
      (q, idx) => `
      <div class="question-card">
        <div class="question-stem">
          <span class="badge badge-navy" style="margin-right:6px;">${escapeHtml(q.domain_name)}</span>
          ${idx + 1}. ${escapeHtml(q.question)}
        </div>
        <div class="option-list">
          ${q.options
            .map(
              (opt, optIdx) => `
            <label class="option-item">
              <input type="radio" name="${escapeHtml(q.diag_id)}" value="${optIdx}" required />
              <span>${escapeHtml(opt)}</span>
            </label>`
            )
            .join('')}
        </div>
      </div>`
    )
    .join('');
}

function renderGapSection() {
  const { domainGaps, gOverall, sReadiness } = state.dashboard.gapSummary;
  $('gapFormulaSummary').innerHTML = `G<sub>overall</sub> = ${gOverall.toFixed(3)} &nbsp;|&nbsp; S<sub>readiness</sub> = ${sReadiness}`;

  const barsHtml = domainGaps
    .map((g) => {
      const obsPct = Math.round(g.c_obs * 100);
      const gapPct = Math.round(g.gap_value * 100);
      return `
        <div class="gap-bar-row">
          <div class="gap-bar-meta">
            <strong>${escapeHtml(g.domain_name)}</strong>
            <span>Target: ${g.c_req.toFixed(2)} | Observed: ${g.c_obs.toFixed(2)} | Gap G<sub>i</sub>: <strong>${g.gap_value.toFixed(2)}</strong></span>
          </div>
          <div class="gap-track" title="Observed ${g.c_obs.toFixed(2)} vs Target ${g.c_req.toFixed(2)}">
            <div class="gap-fill-observed" style="width:${obsPct}%"></div>
            ${
              gapPct > 0
                ? `<div class="gap-fill-deficit" style="left:${obsPct}%;width:${gapPct}%"></div>`
                : ''
            }
          </div>
        </div>`;
    })
    .join('');

  $('gapBarsContainer').innerHTML =
    barsHtml +
    `<div class="gap-legend">
      <span><span class="legend-swatch" style="background:#1e293b;"></span>Observed Proficiency (C<sub>obs,i</sub>)</span>
      <span><span class="legend-swatch" style="background:repeating-linear-gradient(-45deg,#cbd5e1,#cbd5e1 4px,#f8fafc 4px,#f8fafc 8px);"></span>Skill Gap to Target (G<sub>i</sub>)</span>
    </div>`;

  $('gapTableBody').innerHTML = domainGaps
    .map(
      (g) => `
      <tr>
        <td>${g.priority_rank ? `<span class="badge badge-amber">#${g.priority_rank}</span>` : '—'}</td>
        <td><strong>${escapeHtml(g.domain_name)}</strong><br><small class="hint-text">${escapeHtml(g.category)}</small></td>
        <td>${g.c_req.toFixed(2)}</td>
        <td>${g.c_obs.toFixed(2)}</td>
        <td><strong>${g.gap_value.toFixed(2)}</strong></td>
        <td>${g.weight.toFixed(2)}</td>
        <td>${g.weighted_severity.toFixed(3)}</td>
        <td><span class="badge ${g.gap_value > 0 ? 'badge-amber' : 'badge-teal'}">${escapeHtml(g.status)}</span></td>
      </tr>`
    )
    .join('');
}

function renderIgotSection() {
  const { recommendedCourses, completedCourses } = state.dashboard;

  $('igotRecommendationsList').innerHTML =
    recommendedCourses.length === 0
      ? '<p class="panel-desc">All available iGOT Karmayogi courses in this catalogue have been completed.</p>'
      : recommendedCourses
          .map(
            (c) => `
        <div class="item-card">
          <div>
            <div class="item-card-title">
              ${c.priority_rank ? `<span class="badge badge-amber" style="margin-right:6px;">Priority ${c.priority_rank} (Gap ${c.gap_value.toFixed(2)})</span>` : '<span class="badge badge-teal" style="margin-right:6px;">Enrichment</span>'}
              ${escapeHtml(c.course_title)}
            </div>
            <div class="item-card-sub">
              Domain: <strong>${escapeHtml(c.domain_name)}</strong> • ${escapeHtml(c.provider)} • ${escapeHtml(c.difficulty_level)} • ${c.duration_hours} hrs • Relevance R<sub>score</sub>: ${c.r_score}
            </div>
          </div>
          <div class="item-card-actions">
            <a class="btn btn-sm" href="${escapeHtml(c.ecosystem_url)}" target="_blank" rel="noopener noreferrer">Open iGOT</a>
            <button class="btn btn-teal btn-sm" onclick="completeIgotCourse('${escapeHtml(c.course_id)}')">Mark Completed</button>
          </div>
        </div>`
          )
          .join('');

  $('igotCompletedList').innerHTML =
    completedCourses.length === 0
      ? '<p class="panel-desc">No completed iGOT modules recorded yet for this learner.</p>'
      : completedCourses
          .map(
            (c) => `
        <div class="item-card">
          <div>
            <div class="item-card-title">${escapeHtml(c.course_title)}</div>
            <div class="item-card-sub">${escapeHtml(c.provider)} • ${c.duration_hours} hrs</div>
          </div>
          <span class="badge badge-teal">Completed</span>
        </div>`
          )
          .join('');
}

window.completeIgotCourse = async function (courseId) {
  try {
    state.dashboard = await apiFetch('/api/courses/complete', {
      method: 'POST',
      body: JSON.stringify({ course_id: courseId })
    });
    renderAll();
    showToast('iGOT module logged as completed. Competency score & Readiness Index updated!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function renderUploadDomainOptions() {
  const domains = state.dashboard.gapSummary.domainGaps;
  $('targetDomainSelect').innerHTML = domains
    .map((d) => `<option value="${escapeHtml(d.competency_id)}">${escapeHtml(d.domain_name)}</option>`)
    .join('');
}

async function loadSamples() {
  const data = await apiFetch('/api/samples');
  const container = $('sampleButtons');
  container.innerHTML = data.samples
    .map(
      (name) =>
        `<button type="button" class="btn btn-sm" onclick="useSampleManual('${escapeHtml(name)}')">${escapeHtml(
          name
        )}</button>`
    )
    .join('');
}

window.useSampleManual = async function (fileName) {
  try {
    const sample = await apiFetch(`/api/samples/${encodeURIComponent(fileName)}`);
    state.uploadedFilePayload = {
      fileName: sample.fileName,
      mimeType: sample.mimeType,
      contentBase64: sample.contentBase64
    };
    const decoded = atob(sample.contentBase64);
    $('rawTextInput').value = decoded;
    $('fileStatusNote').textContent = `Loaded sample manual: ${sample.fileName}`;
    showToast(`Loaded "${sample.fileName}" into the extractor. Click "Validate, Extract & Generate MCQs".`);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function handleFilePick(e) {
  const file = e.target.files[0];
  if (!file) {
    state.uploadedFilePayload = null;
    $('fileStatusNote').textContent = 'No file selected.';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const b64 = String(reader.result || '').split(',')[1] || '';
    state.uploadedFilePayload = {
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      contentBase64: b64
    };
    $('fileStatusNote').textContent = `Ready: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
  };
  reader.readAsDataURL(file);
}

async function handleGenerateMcqs(e) {
  e.preventDefault();
  const rawText = $('rawTextInput').value.trim();
  const payload = {
    competencyId: $('targetDomainSelect').value,
    difficultyLevel: $('difficultySelect').value,
    questionCount: Number($('questionCountSelect').value),
    topicFilter: $('topicFilterInput').value.trim()
  };

  if (state.uploadedFilePayload && (!$('materialFile').files.length || !rawText)) {
    Object.assign(payload, state.uploadedFilePayload);
  } else if ($('materialFile').files.length && state.uploadedFilePayload) {
    Object.assign(payload, state.uploadedFilePayload);
  } else if (rawText) {
    payload.fileName = 'pasted_statistical_excerpt.txt';
    payload.mimeType = 'text/plain';
    payload.rawText = rawText;
  } else {
    showToast('Please upload a PDF/TXT manual, load a sample manual, or paste text first.', 'error');
    return;
  }

  const btn = $('generateMcqBtn');
  btn.disabled = true;
  btn.textContent = 'Extracting & Synthesizing...';

  try {
    const res = await apiFetch('/api/materials/generate', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    state.lastGeneratedQuizId = res.quiz.quiz_id;
    $('generationOutputPanel').classList.remove('hidden');
    $('genQuizTitle').textContent = res.quiz.quiz_title;
    $('genStatsSummary').textContent = `Parsed ${res.extractionStats.words} words across ${res.extractionStats.passages} topical passages • Generated ${res.items.length} verified MCQs (${res.quiz.difficulty_level})`;

    $('genConceptsChips').innerHTML = res.concepts
      .map((c) => `<span class="chip">${escapeHtml(c)}</span>`)
      .join('');

    $('genMcqPreviewList').innerHTML = res.items
      .map(
        (m, i) => `
        <div class="question-card" data-qid="${escapeHtml(m.question_id)}">
          <div class="question-stem">Q${i + 1}. ${escapeHtml(m.question_stem)}</div>
          <div class="stack-sm">
            <div><strong>A)</strong> ${escapeHtml(m.option_a)}</div>
            <div><strong>B)</strong> ${escapeHtml(m.option_b)}</div>
            <div><strong>C)</strong> ${escapeHtml(m.option_c)}</div>
            <div><strong>D)</strong> ${escapeHtml(m.option_d)}</div>
          </div>
          <div class="explanation-box">
            <strong>Key: ${escapeHtml(m.correct_option)}</strong> — ${escapeHtml(m.explanation)}
          </div>
        </div>`
      )
      .join('');

    await refreshDashboard();
    showToast(`Generated ${res.items.length} MCQs and published quiz "${res.quiz.quiz_title}".`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Validate, Extract & Generate MCQs';
  }
}

function renderQuizSelect() {
  const sel = $('quizSelect');
  const quizzes = state.dashboard.quizzes;
  const current = state.activeQuiz?.quiz?.quiz_id || quizzes[0]?.quiz_id || '';
  sel.innerHTML = quizzes
    .map(
      (q) =>
        `<option value="${escapeHtml(q.quiz_id)}" ${q.quiz_id === current ? 'selected' : ''}>${escapeHtml(
          q.quiz_title
        )} (${q.total_questions} Qs)</option>`
    )
    .join('');

  if (!state.activeQuiz && current) {
    openQuiz(current);
  }
}

async function openQuiz(quizId) {
  try {
    const data = await apiFetch(`/api/quizzes/${encodeURIComponent(quizId)}`);
    state.activeQuiz = data;
    $('quizSelect').value = quizId;
    $('quizResultContainer').classList.add('hidden');
    renderActiveQuiz();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderActiveQuiz() {
  const container = $('activeQuizContainer');
  if (!state.activeQuiz) {
    container.innerHTML = '<p class="panel-desc">No quizzes available.</p>';
    return;
  }
  const { quiz, items } = state.activeQuiz;
  container.innerHTML = `
    <div class="chip" style="align-self:flex-start;">
      Domain: <strong>${escapeHtml(quiz.domain_name)}</strong> • Difficulty: ${escapeHtml(quiz.difficulty_level)} • ${items.length} Questions
    </div>
    <form id="activeQuizForm" class="stack-md">
      ${items
        .map(
          (item, idx) => `
        <div class="question-card">
          <div class="question-stem">${idx + 1}. ${escapeHtml(item.question_stem)}</div>
          <div class="option-list">
            ${['A', 'B', 'C', 'D']
              .map((letter) => {
                const text = item[`option_${letter.toLowerCase()}`];
                return `
                  <label class="option-item">
                    <input type="radio" name="${escapeHtml(item.question_id)}" value="${letter}" required />
                    <span><strong>${letter})</strong> ${escapeHtml(text)}</span>
                  </label>`;
              })
              .join('')}
          </div>
        </div>`
        )
        .join('')}
      <div class="panel-actions">
        <button type="submit" class="btn btn-primary">Submit Quiz &amp; Update Mastery</button>
      </div>
    </form>`;

  $('activeQuizForm').addEventListener('submit', handleQuizSubmit);
}

async function handleQuizSubmit(e) {
  e.preventDefault();
  const quizId = state.activeQuiz.quiz.quiz_id;
  const answers = {};
  const fd = new FormData(e.target);
  for (const [k, v] of fd.entries()) {
    answers[k] = v;
  }

  try {
    const res = await apiFetch(`/api/quizzes/${encodeURIComponent(quizId)}/submit`, {
      method: 'POST',
      body: JSON.stringify({ answers })
    });
    state.dashboard = res.dashboard;
    renderAll();

    const resultBox = $('quizResultContainer');
    resultBox.classList.remove('hidden');
    resultBox.innerHTML = `
      <div class="panel" style="margin-top:14px; border-color:#bfdbfe; background:#f8fafc;">
        <h3>Quiz Graded: ${res.result.score_obtained} / ${res.result.max_score} (${res.result.accuracy_pct}%)</h3>
        <p class="panel-desc" style="margin-bottom:12px;">
          Updated Domain Proficiency (C<sub>obs,i</sub>): <strong>${res.updatedDomainScore.toFixed(2)}</strong> • New Readiness Index: <strong>${res.result.readiness_snapshot} / 100</strong>
        </p>
        <div class="stack-sm">
          ${res.review
            .map(
              (r, i) => `
            <div class="question-card">
              <div class="question-stem">
                <span class="badge ${r.is_correct ? 'badge-teal' : 'badge-red'}" style="margin-right:6px;">
                  ${r.is_correct ? 'Correct' : 'Incorrect'}
                </span>
                ${i + 1}. ${escapeHtml(r.question_stem)}
              </div>
              <div class="item-card-sub">Your Answer: <strong>${escapeHtml(r.selected_option || 'None')}</strong> • Correct Key: <strong>${escapeHtml(r.correct_option)}</strong></div>
              <div class="explanation-box">${escapeHtml(r.explanation)}</div>
            </div>`
            )
            .join('')}
        </div>
      </div>`;

    showToast(`Quiz logged! Readiness Index is now ${res.result.readiness_snapshot} / 100.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderAnalyticsSection() {
  const results = state.dashboard.assessmentResults;
  const chartBox = $('readinessTrendChart');

  if (results.length === 0) {
    chartBox.innerHTML = '<p class="panel-desc">Complete a diagnostic or practice quiz to plot longitudinal readiness trends.</p>';
  } else {
    const width = 680;
    const height = 210;
    const padX = 48;
    const padY = 26;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;

    const points = results.map((r, i) => {
      const x = results.length === 1 ? padX + plotW / 2 : padX + (i / (results.length - 1)) * plotW;
      const val = Math.max(0, Math.min(100, Number(r.readiness_snapshot || r.accuracy_pct)));
      const y = padY + ((100 - val) / 100) * plotH;
      return { x, y, val, label: new Date(r.completed_at).toLocaleDateString() };
    });

    const polyline = points.map((p) => `${p.x},${p.y}`).join(' ');
    chartBox.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="210" role="img" aria-label="Readiness score trend">
        <line x1="${padX}" y1="${padY}" x2="${padX}" y2="${height - padY}" stroke="#cbd5e1" />
        <line x1="${padX}" y1="${height - padY}" x2="${width - padX}" y2="${height - padY}" stroke="#cbd5e1" />
        <text x="10" y="${padY + 4}" font-size="11" fill="#64748b">100</text>
        <text x="16" y="${padY + plotH / 2 + 4}" font-size="11" fill="#64748b">50</text>
        <text x="22" y="${height - padY + 4}" font-size="11" fill="#64748b">0</text>
        <polyline fill="none" stroke="#1e3a8a" stroke-width="2.5" points="${polyline}" />
        ${points
          .map(
            (p) => `
          <circle cx="${p.x}" cy="${p.y}" r="4.5" fill="#0f766e" stroke="#ffffff" stroke-width="1.5" />
          <text x="${p.x}" y="${p.y - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a">${p.val}</text>
          <text x="${p.x}" y="${height - 6}" text-anchor="middle" font-size="10" fill="#64748b">${escapeHtml(p.label)}</text>`
          )
          .join('')}
      </svg>`;
  }

  $('historyTableBody').innerHTML =
    results.length === 0
      ? '<tr><td colspan="5">No assessment attempts recorded yet.</td></tr>'
      : results
          .slice()
          .reverse()
          .map(
            (r) => `
        <tr>
          <td>${escapeHtml(new Date(r.completed_at).toLocaleString())}</td>
          <td><strong>${escapeHtml(r.quiz_title)}</strong></td>
          <td>${r.score_obtained} / ${r.max_score}</td>
          <td>${r.accuracy_pct}%</td>
          <td><strong>${r.readiness_snapshot} / 100</strong></td>
        </tr>`
          )
          .join('');
}

async function loadAdminView() {
  try {
    const data = await apiFetch('/api/admin/cohort');
    state.adminData = data;
    $('adminAccessDenied').classList.add('hidden');
    $('adminWorkspace').classList.remove('hidden');

    $('cohortTableBody').innerHTML = data.cohort
      .map(
        (c) => `
      <tr>
        <td><strong>${escapeHtml(c.full_name)}</strong></td>
        <td>${escapeHtml(c.employee_or_roll_id)}</td>
        <td>${escapeHtml(c.role_title)}</td>
        <td>${escapeHtml(c.department)}</td>
        <td><strong>${c.sReadiness} / 100</strong></td>
        <td>${escapeHtml(c.topGapDomain)}</td>
        <td>${c.attempts}</td>
      </tr>`
      )
      .join('');

    const roleSel = $('adminRoleSelect');
    const roles = Object.keys(data.roleBenchmarks);
    roleSel.innerHTML = roles.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
    renderAdminBenchmarks();
  } catch (err) {
    if (err.status === 403) {
      $('adminWorkspace').classList.add('hidden');
      $('adminAccessDenied').classList.remove('hidden');
    } else {
      showToast(err.message, 'error');
    }
  }
}

function renderAdminBenchmarks() {
  if (!state.adminData) return;
  const role = $('adminRoleSelect').value;
  const roleMap = state.adminData.roleBenchmarks[role] || {};
  $('adminBenchmarkRows').innerHTML = state.adminData.domains
    .map((dom) => {
      const cfg = roleMap[dom.competency_id] || { benchmark_score: dom.benchmark_score, weight: dom.weight };
      return `
      <div class="admin-bench-row">
        <div><strong>${escapeHtml(dom.domain_name)}</strong><br><small class="hint-text">${escapeHtml(dom.category)}</small></div>
        <div class="form-field">
          <label>Target C<sub>req,i</sub></label>
          <input type="number" step="0.05" min="0.1" max="1" value="${cfg.benchmark_score}" id="req_${dom.competency_id}" class="text-input" />
        </div>
        <div class="form-field">
          <label>Weight w<sub>i</sub></label>
          <input type="number" step="0.05" min="0.1" max="3" value="${cfg.weight}" id="wt_${dom.competency_id}" class="text-input" />
        </div>
        <button class="btn btn-primary btn-sm" onclick="saveBenchmark('${escapeHtml(role)}','${escapeHtml(dom.competency_id)}')">Save</button>
      </div>`;
    })
    .join('');
}

window.saveBenchmark = async function (roleTitle, competencyId) {
  const benchmark_score = Number($(`req_${competencyId}`).value);
  const weight = Number($(`wt_${competencyId}`).value);
  try {
    const res = await apiFetch('/api/admin/benchmarks', {
      method: 'POST',
      body: JSON.stringify({ role_title: roleTitle, competency_id: competencyId, benchmark_score, weight })
    });
    state.adminData.roleBenchmarks = res.roleBenchmarks;
    await refreshDashboard();
    showToast(`Updated benchmark for ${roleTitle}.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
};

init().catch((err) => showToast(`Initialization error: ${err.message}`, 'error'));
