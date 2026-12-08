/**
 * Competency Gap Engine & Personalized iGOT Karmayogi Recommendation Ranker
 * Implements Equations 5.1, 5.2, and 5.3 from Section 5.10 of the Gyaan-Setu specification.
 */

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Compute domain-level gaps, weighted overall gap index, and readiness index.
 * @param {Array} domains - CompetencyDomain records for the learner's target role
 * @param {Object} observedScores - Map of competency_id -> observed score in [0, 1]
 * @returns {Object} { domainGaps, gOverall, sReadiness, priorityGapCount }
 */
function computeCompetencyGaps(domains, observedScores = {}) {
  let weightedGapSum = 0;
  let weightSum = 0;

  const rawGaps = domains.map((domain) => {
    const cReq = Number(domain.benchmark_score);
    const weight = Number(domain.weight || 1.0);
    const rawObs = observedScores[domain.competency_id];
    const cObs = rawObs === undefined || rawObs === null ? 0.5 : Math.max(0, Math.min(1, Number(rawObs)));

    // Equation 5.1: G_i = max(0, C_req,i - C_obs,i)
    const gapValue = round3(Math.max(0, cReq - cObs));
    const weightedSeverity = round3(weight * gapValue);

    weightedGapSum += weight * gapValue;
    weightSum += weight;

    return {
      competency_id: domain.competency_id,
      domain_name: domain.domain_name,
      category: domain.category,
      description: domain.description,
      c_req: round3(cReq),
      c_obs: round3(cObs),
      weight: round3(weight),
      gap_value: gapValue,
      weighted_severity: weightedSeverity,
      status: gapValue > 0 ? 'Gap Detected' : 'Proficient'
    };
  });

  // Sort deficits by weighted severity (w_i * G_i) descending, then gap_value descending
  const sorted = [...rawGaps].sort((a, b) => {
    if (b.weighted_severity !== a.weighted_severity) {
      return b.weighted_severity - a.weighted_severity;
    }
    return b.gap_value - a.gap_value;
  });

  let rank = 1;
  const domainGaps = sorted.map((item) => ({
    ...item,
    priority_rank: item.gap_value > 0 ? rank++ : null
  }));

  // Equation 5.2: G_overall = sum(w_i * G_i) / sum(w_i)
  const gOverall = weightSum > 0 ? round3(weightedGapSum / weightSum) : 0;

  // Equation 5.3: S_readiness = 100 * (1 - G_overall)
  const sReadiness = round1(100 * (1 - gOverall));

  const priorityGapCount = domainGaps.filter((d) => d.gap_value > 0).length;

  return {
    domainGaps,
    gOverall,
    sReadiness,
    priorityGapCount
  };
}

/**
 * Rank candidate iGOT Karmayogi courses by weighted gap severity and difficulty alignment.
 * Filters out already completed courses.
 * @param {Array} domainGaps - Output from computeCompetencyGaps
 * @param {Array} courses - iGOTCourse records
 * @param {Array<string>} completedCourseIds - IDs of completed courses
 */
function recommendIGOTCourses(domainGaps, courses, completedCourseIds = []) {
  const completedSet = new Set(completedCourseIds);
  const gapByDomain = new Map(domainGaps.map((g) => [g.competency_id, g]));

  const scored = courses
    .filter((course) => !completedSet.has(course.course_id))
    .map((course) => {
      const domainGap = gapByDomain.get(course.competency_id);
      if (!domainGap) return null;

      // Difficulty alignment bonus: Foundational/Intermediate fits larger gaps; Advanced fits smaller/proficient
      let difficultyFit = 0.85;
      if (domainGap.gap_value >= 0.2 && course.difficulty_level === 'Intermediate') difficultyFit = 1.0;
      else if (domainGap.gap_value >= 0.25 && course.difficulty_level === 'Foundational') difficultyFit = 1.0;
      else if (domainGap.gap_value > 0 && domainGap.gap_value < 0.15 && course.difficulty_level === 'Advanced') difficultyFit = 0.95;
      else if (domainGap.gap_value === 0 && course.difficulty_level === 'Advanced') difficultyFit = 0.6;

      // Course relevance score R_score (scale 0..100)
      const baseSignal = domainGap.gap_value > 0 ? domainGap.weighted_severity : 0.02;
      const rScore = round1(baseSignal * difficultyFit * 100);

      return {
        ...course,
        domain_name: domainGap.domain_name,
        gap_value: domainGap.gap_value,
        priority_rank: domainGap.priority_rank,
        weighted_severity: domainGap.weighted_severity,
        r_score: rScore,
        recommendation_type: domainGap.gap_value > 0 ? 'Targeted Remediation' : 'Advanced Enrichment'
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (b.gap_value > 0 && a.gap_value === 0) return 1;
      if (a.gap_value > 0 && b.gap_value === 0) return -1;
      return b.r_score - a.r_score;
    });

  return scored;
}

module.exports = {
  computeCompetencyGaps,
  recommendIGOTCourses
};

