/**
 * Structured Relational Persistence Store (JSON-backed representation of Section 5.11 ER Schema)
 * Entities: UserProfile, CompetencyDomain, CompetencyGap, iGOTCourse,
 *           LearningMaterial, GeneratedQuiz, MCQItem, AssessmentResult
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

function hashPassword(plain) {
  return crypto.createHash('sha256').update(plain).digest('hex');
}

function createInitialData() {
  const users = [
    {
      user_id: 'u_analyst',
      full_name: 'Aman Prakash Singh',
      employee_or_roll_id: '2500970130018',
      role_title: 'Statistical Analyst',
      access_role: 'learner',
      department: 'National Accounts & Macroeconomic Division',
      email: 'aman.analyst@oss.gov.in',
      password_hash: hashPassword('gyaansetu123'),
      created_at: '2026-11-10T09:00:00Z',
      observed_scores: {
        dom_sampling: 0.75,
        dom_metadata: 0.50,
        dom_validation: 0.63,
        dom_governance: 0.65,
        dom_tools: 0.78
      },
      completed_courses: ['igot_105']
    },
    {
      user_id: 'u_field',
      full_name: 'Anjna Rajput',
      employee_or_roll_id: '2500970130025',
      role_title: 'Field Survey Officer',
      access_role: 'learner',
      department: 'Field Operations & Household Surveys',
      email: 'anjna.field@oss.gov.in',
      password_hash: hashPassword('gyaansetu123'),
      created_at: '2026-11-12T10:30:00Z',
      observed_scores: {
        dom_sampling: 0.78,
        dom_metadata: 0.62,
        dom_validation: 0.52,
        dom_governance: 0.70,
        dom_tools: 0.55
      },
      completed_courses: []
    },
    {
      user_id: 'u_officer',
      full_name: 'Abhineet Chaubey',
      employee_or_roll_id: '2500970130006',
      role_title: 'Statistical Officer',
      access_role: 'learner',
      department: 'State Directorate of Economics & Statistics',
      email: 'abhineet.officer@oss.gov.in',
      password_hash: hashPassword('gyaansetu123'),
      created_at: '2026-11-15T11:15:00Z',
      observed_scores: {
        dom_sampling: 0.58,
        dom_metadata: 0.64,
        dom_validation: 0.72,
        dom_governance: 0.60,
        dom_tools: 0.68
      },
      completed_courses: []
    },
    {
      user_id: 'u_admin',
      full_name: 'Dr. Javed Miya',
      employee_or_roll_id: 'FAC-IT-01',
      role_title: 'Training Admin',
      access_role: 'admin',
      department: 'MoSPI / Capacity Building Oversight',
      email: 'admin@oss.gov.in',
      password_hash: hashPassword('admin123'),
      created_at: '2026-11-01T08:00:00Z',
      observed_scores: {
        dom_sampling: 0.92,
        dom_metadata: 0.90,
        dom_validation: 0.91,
        dom_governance: 0.94,
        dom_tools: 0.89
      },
      completed_courses: ['igot_101', 'igot_102', 'igot_103']
    }
  ];

  // Domains configured so Statistical Analyst matches Figure 7.1 exact values (Readiness 84.2, G_overall 0.158)
  const domains = [
    {
      competency_id: 'dom_sampling',
      domain_name: 'Sampling Design',
      category: 'Statistical Methodology',
      target_role: 'All OSS Roles',
      benchmark_score: 0.85,
      weight: 1.0,
      description: 'Stratified random sampling, cluster frames, sample size determination, and variance estimation.'
    },
    {
      competency_id: 'dom_metadata',
      domain_name: 'Metadata Standards',
      category: 'Data Interoperability',
      target_role: 'All OSS Roles',
      benchmark_score: 0.80,
      weight: 1.15,
      description: 'Official statistical metadata frameworks, SDMX exchange standards, and classification codes.'
    },
    {
      competency_id: 'dom_validation',
      domain_name: 'Survey Validation',
      category: 'Data Quality',
      target_role: 'All OSS Roles',
      benchmark_score: 0.85,
      weight: 1.05,
      description: 'Digital survey validation rules, outlier screening, imputation checks, and field audit controls.'
    },
    {
      competency_id: 'dom_governance',
      domain_name: 'Data Governance',
      category: 'Ethics & Compliance',
      target_role: 'All OSS Roles',
      benchmark_score: 0.75,
      weight: 0.95,
      description: 'Respondent confidentiality, microdata anonymization, institutional sharing policies, and compliance.'
    },
    {
      competency_id: 'dom_tools',
      domain_name: 'Statistical Tools',
      category: 'Digital & Analytical',
      target_role: 'All OSS Roles',
      benchmark_score: 0.80,
      weight: 0.85,
      description: 'CAPI mobile survey instrumentation, time-series modeling, and automated tabulation workflows.'
    }
  ];

  // Role-specific benchmark overrides so Field Survey Officer & Statistical Officer reflect Table 7.1
  const roleBenchmarks = {
    'Statistical Analyst': {
      dom_sampling: { benchmark_score: 0.85, weight: 1.0 },
      dom_metadata: { benchmark_score: 0.80, weight: 1.15 },
      dom_validation: { benchmark_score: 0.85, weight: 1.05 },
      dom_governance: { benchmark_score: 0.75, weight: 0.95 },
      dom_tools: { benchmark_score: 0.80, weight: 0.85 }
    },
    'Field Survey Officer': {
      dom_sampling: { benchmark_score: 0.80, weight: 1.1 },
      dom_metadata: { benchmark_score: 0.70, weight: 0.8 },
      dom_validation: { benchmark_score: 0.85, weight: 1.25 },
      dom_governance: { benchmark_score: 0.75, weight: 0.95 },
      dom_tools: { benchmark_score: 0.80, weight: 1.1 }
    },
    'Statistical Officer': {
      dom_sampling: { benchmark_score: 0.85, weight: 1.2 },
      dom_metadata: { benchmark_score: 0.80, weight: 1.0 },
      dom_validation: { benchmark_score: 0.80, weight: 1.0 },
      dom_governance: { benchmark_score: 0.80, weight: 1.05 },
      dom_tools: { benchmark_score: 0.75, weight: 0.85 }
    },
    'Training Admin': {
      dom_sampling: { benchmark_score: 0.85, weight: 1.0 },
      dom_metadata: { benchmark_score: 0.85, weight: 1.0 },
      dom_validation: { benchmark_score: 0.85, weight: 1.0 },
      dom_governance: { benchmark_score: 0.85, weight: 1.0 },
      dom_tools: { benchmark_score: 0.85, weight: 1.0 }
    }
  };

  const courses = [
    {
      course_id: 'igot_101',
      competency_id: 'dom_metadata',
      course_title: 'Official Statistical Metadata & SDMX Standards',
      provider: 'iGOT Karmayogi • MoSPI',
      difficulty_level: 'Intermediate',
      duration_hours: 4.5,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    },
    {
      course_id: 'igot_102',
      competency_id: 'dom_validation',
      course_title: 'Digital Data Quality Assurance & Survey Validation',
      provider: 'iGOT Karmayogi • NSSTA',
      difficulty_level: 'Intermediate',
      duration_hours: 5.0,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    },
    {
      course_id: 'igot_103',
      competency_id: 'dom_sampling',
      course_title: 'Advanced Survey Sampling & Variance Estimation',
      provider: 'iGOT Karmayogi • ISI / MoSPI',
      difficulty_level: 'Intermediate',
      duration_hours: 6.0,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    },
    {
      course_id: 'igot_104',
      competency_id: 'dom_governance',
      course_title: 'Data Privacy & Confidentiality Governance',
      provider: 'iGOT Karmayogi • MeitY / MoSPI',
      difficulty_level: 'Foundational',
      duration_hours: 3.0,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    },
    {
      course_id: 'igot_105',
      competency_id: 'dom_tools',
      course_title: 'Time-Series & Macroeconomic Indicator Modeling',
      provider: 'iGOT Karmayogi • NSSTA',
      difficulty_level: 'Advanced',
      duration_hours: 5.5,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    },
    {
      course_id: 'igot_106',
      competency_id: 'dom_tools',
      course_title: 'Mobile Survey Instrumentation (CAPI) for Field Investigators',
      provider: 'iGOT Karmayogi • NSSO',
      difficulty_level: 'Foundational',
      duration_hours: 3.5,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    },
    {
      course_id: 'igot_107',
      competency_id: 'dom_metadata',
      course_title: 'National Classification Codes & Reference Metadata',
      provider: 'iGOT Karmayogi • MoSPI',
      difficulty_level: 'Foundational',
      duration_hours: 2.5,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    },
    {
      course_id: 'igot_108',
      competency_id: 'dom_sampling',
      course_title: 'Sampling Frame Maintenance & Household Enumeration Protocols',
      provider: 'iGOT Karmayogi • NSSO',
      difficulty_level: 'Foundational',
      duration_hours: 4.0,
      ecosystem_url: 'https://igotkarmayogi.gov.in/'
    }
  ];

  const materials = [
    {
      material_id: 'mat_sample_1',
      uploaded_by: 'u_analyst',
      file_name: 'National_Statistical_Standards_Manual.txt',
      file_type: 'TEXT',
      competency_id: 'dom_sampling',
      extracted_text_summary:
        'Covers stratified random sampling, sampling variance reduction, SDMX metadata schemas, digital survey validation rules, and official confidentiality governance.',
      upload_timestamp: '2026-12-01T10:15:00Z'
    }
  ];

  const quizzes = [
    {
      quiz_id: 'quiz_sample_1',
      material_id: 'mat_sample_1',
      competency_id: 'dom_sampling',
      quiz_title: 'National Statistical Standards & Sampling Check',
      difficulty_level: 'Intermediate',
      total_questions: 4,
      status: 'Published',
      created_at: '2026-12-01T10:16:00Z'
    }
  ];

  const mcqItems = [
    {
      question_id: 'q_1',
      quiz_id: 'quiz_sample_1',
      question_stem:
        'What is the primary methodological purpose of partitioning a population into homogeneous strata before drawing samples in stratified random sampling?',
      option_a: 'To eliminate the need for a sampling frame across all administrative regions.',
      option_b: 'To reduce overall sampling variance and improve precision of subgroup estimates.',
      option_c: 'To ensure every cluster has identical physical boundaries regardless of population size.',
      option_d: 'To replace probability-based selection with convenience-based field enumeration.',
      correct_option: 'B',
      explanation:
        'Correct Answer: Option B. Grouping homogeneous units into strata reduces within-stratum variability, thereby lowering overall sampling variance compared to simple random sampling of equal size.'
    },
    {
      question_id: 'q_2',
      quiz_id: 'quiz_sample_1',
      question_stem:
        'Which international standard provides the structural framework for exchanging official statistical data and reference metadata across agencies?',
      option_a: 'SDMX (Statistical Data and Metadata eXchange).',
      option_b: 'Unstructured comma-separated spreadsheet dumps without schemas.',
      option_c: 'Ad-hoc regional enumeration notes without classification codes.',
      option_d: 'Proprietary single-user desktop database locks.',
      correct_option: 'A',
      explanation:
        'Correct Answer: Option A. SDMX standardizes statistical data structures, code lists, and metadata exchange across national and international agencies.'
    },
    {
      question_id: 'q_3',
      quiz_id: 'quiz_sample_1',
      question_stem:
        'During CAPI-based household survey validation, why are automated range and consistency checks enforced at the point of data capture?',
      option_a: 'To increase manual post-survey coding delays at state directorates.',
      option_b: 'To detect logical discrepancies and out-of-range entries immediately during field enumeration.',
      option_c: 'To remove interviewer identifiers from audit trails permanently.',
      option_d: 'To convert probability weights into unweighted raw counts.',
      correct_option: 'B',
      explanation:
        'Correct Answer: Option B. Real-time CAPI edit checks catch implausible responses or routing violations while the investigator is still with the respondent.'
    },
    {
      question_id: 'q_4',
      quiz_id: 'quiz_sample_1',
      question_stem:
        'Under Official Statistical System data governance principles, what must occur prior to releasing household microdata for external research?',
      option_a: 'Publishing direct respondent names and street addresses for transparency.',
      option_b: 'Applying statistical disclosure control and anonymization to protect respondent confidentiality.',
      option_c: 'Deleting all metadata definitions and survey questionnaires.',
      option_d: 'Replacing sample weights with arbitrary constants.',
      correct_option: 'B',
      explanation:
        'Correct Answer: Option B. Microdata dissemination requires formal anonymization and disclosure control so individual respondents cannot be re-identified.'
    }
  ];

  // Diagnostic baseline items across the 5 domains
  const diagnosticBank = [
    {
      diag_id: 'diag_1',
      competency_id: 'dom_sampling',
      question: 'When population units vary widely across regions, which technique lowers sampling variance most effectively?',
      options: [
        'Stratified random sampling using homogeneous strata',
        'Convenience sampling at district headquarters',
        'Single-stage judgmental selection',
        'Unweighted snow-ball enumeration'
      ],
      correct_index: 0
    },
    {
      diag_id: 'diag_2',
      competency_id: 'dom_metadata',
      question: 'Which framework standardizes code lists, Data Structure Definitions (DSDs), and official metadata exchange?',
      options: [
        'SDMX (Statistical Data and Metadata eXchange)',
        'Unindexed PDF circulars',
        'Local spreadsheet formatting',
        'Manual register numbering'
      ],
      correct_index: 0
    },
    {
      diag_id: 'diag_3',
      competency_id: 'dom_validation',
      question: 'What is the main advantage of real-time skip-logic and range validation in digital survey instruments?',
      options: [
        'Prevents invalid responses and structural inconsistencies at data entry',
        'Eliminates the need for supervisor review',
        'Removes the requirement for sampling frames',
        'Increases non-response imputation bias'
      ],
      correct_index: 0
    },
    {
      diag_id: 'diag_4',
      competency_id: 'dom_governance',
      question: 'Which principle governs the release of unit-level survey microdata to external researchers?',
      options: [
        'Statistical disclosure control and respondent anonymization',
        'Publishing raw personal identifiers for auditability',
        'Sharing unencrypted field backups over public links',
        'Omitting consent metadata from survey schedules'
      ],
      correct_index: 0
    },
    {
      diag_id: 'diag_5',
      competency_id: 'dom_tools',
      question: 'In macroeconomic time-series reporting, why is seasonal adjustment applied to monthly indicators?',
      options: [
        'To separate underlying trend-cycle movements from recurring calendar/seasonal effects',
        'To inflate year-over-year growth rates artificially',
        'To replace index weights with constant integers',
        'To discard baseline reference periods'
      ],
      correct_index: 0
    }
  ];

  const assessmentResults = [
    {
      result_id: 'res_init_1',
      user_id: 'u_analyst',
      quiz_id: 'quiz_sample_1',
      quiz_title: 'Baseline Diagnostic Check',
      competency_id: 'dom_sampling',
      score_obtained: 3,
      max_score: 4,
      accuracy_pct: 75.0,
      readiness_snapshot: 79.4,
      completed_at: '2026-11-20T14:20:00Z'
    },
    {
      result_id: 'res_init_2',
      user_id: 'u_analyst',
      quiz_id: 'quiz_sample_1',
      quiz_title: 'National Statistical Standards & Sampling Check',
      competency_id: 'dom_sampling',
      score_obtained: 4,
      max_score: 5,
      accuracy_pct: 80.0,
      readiness_snapshot: 84.2,
      completed_at: '2026-12-02T16:10:00Z'
    }
  ];

  return {
    users,
    domains,
    roleBenchmarks,
    courses,
    materials,
    quizzes,
    mcqItems,
    diagnosticBank,
    assessmentResults
  };
}

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const initial = createInitialData();
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function readDb() {
  return ensureDb();
}

function writeDb(db) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

module.exports = {
  readDb,
  writeDb,
  hashPassword,
  createInitialData,
  DB_PATH
};

