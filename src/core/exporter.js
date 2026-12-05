/**
 * ATS-safe single-column Markdown, Plain-Text, and Scorecard export formatters
 * with explicit line-level evidence citations, denied-skill zero-credit disclosure,
 * and data provenance records.
 */

export function exportAtsResume(resumeText, format = 'markdown') {
  const clean = String(resumeText || '').replace(/\r\n/g, '\n').trim();
  if (format === 'plain') {
    return clean
      .replace(/^#{1,4}\s+/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/^\s*[-•*▪▸]\s+/gm, '- ');
  }
  return clean;
}

function formatLineRef(prefix, nums) {
  if (!Array.isArray(nums) || nums.length === 0) return '';
  return `${prefix} L${nums.slice(0, 2).join(',L')}`;
}

export function buildScorecardMarkdown(analysis, aiInsights = null) {
  const { matchScore, grade, breakdown, job, keywords, topPriorities, bulletAudits, methodology } = analysis;

  const matchedText = keywords.matchedMustHave
    .map((s) => {
      const refs = [formatLineRef('Resume', s.resumeLines), formatLineRef('JD', s.jdLines)].filter(Boolean).join(' ↔ ');
      return refs ? `${s.label} (${refs})` : s.label;
    })
    .join(', ');

  const missingText = keywords.missingMustHave
    .map((s) => {
      const jdRef = formatLineRef('JD', s.jdLines);
      if (s.explicitlyDenied) {
        const denyRef = formatLineRef('Resume', s.deniedLines);
        const parts = [jdRef, `explicitly denied in ${denyRef || 'resume'} — 0 credit`].filter(Boolean).join(' · ');
        return `${s.label} (${parts})`;
      }
      return jdRef ? `${s.label} (${jdRef})` : s.label;
    })
    .join(', ');

  const missingPreferredText = keywords.missingPreferred
    .map((s) => {
      if (s.explicitlyDenied) {
        const denyRef = formatLineRef('Resume', s.deniedLines);
        return `${s.label} (explicitly denied in ${denyRef || 'resume'} — 0 credit)`;
      }
      return s.label;
    })
    .join(', ');

  const deniedSkills = Array.isArray(keywords.deniedSkills) ? keywords.deniedSkills : [];
  const deniedText = deniedSkills
    .map((s) => {
      const denyRef = formatLineRef('Resume', s.deniedLines);
      return denyRef ? `${s.label} (${denyRef})` : s.label;
    })
    .join(', ');

  const lines = [
    `# RoleFit Studio — ATS Match Scorecard & Evidence Report`,
    ``,
    `- **Target Role:** ${job.roleTitle} @ ${job.company} (${job.workMode})`,
    `- **Overall Match Score:** **${matchScore}/100** (${grade})`,
    `- **Weighted Sub-Scores:** Hard Skills ${breakdown.hardSkills}% (45% wt) · Must-Haves ${breakdown.mustHaveAlignment}% (25% wt) · XYZ Impact ${breakdown.impactQuantification}% (20% wt) · ATS Readiness ${breakdown.atsReadiness}% (10% wt)`,
    ``,
    `## Verified Keyword Coverage (with Line Citations)`,
    `- **Matched Must-Haves (${keywords.matchedMustHave.length}):** ${matchedText || 'None'}`,
    `- **Missing Must-Haves (${keywords.missingMustHave.length}):** ${missingText || 'None — 100% covered!'}`,
    `- **Missing Bonus Skills (${keywords.missingPreferred.length}):** ${missingPreferredText || 'None'}`,
  ];

  if (deniedSkills.length > 0) {
    lines.push(
      `- **Explicitly Denied in Resume — 0 Match Credit (${deniedSkills.length}):** ${deniedText}`,
    );
  }

  lines.push(
    ``,
    `## Priority Action Plan`,
    ...topPriorities.map((p, idx) => `${idx + 1}. **[${p.severity.toUpperCase()}] ${p.title}** — ${p.detail}`),
    ``,
    `## Experience Bullet XYZ Audit (${bulletAudits.length} bullets analyzed)`,
    ...bulletAudits.slice(0, 8).map(
      (b) =>
        `- \`[Resume L${b.lineNumber} · ${b.score}/100]\` ${b.text}${b.issues.length ? `\n  - *Fix:* ${b.issues[0]}` : ''}`,
    ),
  );

  if (aiInsights?.executiveSummary) {
    lines.push(``, `## AI Hiring-Bar Verdict`, aiInsights.executiveSummary);
  }
  if (aiInsights?.companyBrief) {
    lines.push(``, `## Company & Role Intelligence`, aiInsights.companyBrief);
  }
  if (Array.isArray(aiInsights?.citations) && aiInsights.citations.length > 0) {
    lines.push(
      ``,
      `## Live Web Citations (Verified via Anna Web Search)`,
      ...aiInsights.citations.map((c, idx) => `[${idx + 1}] **${c.title || c.url}** — ${c.url}`),
    );
  }
  if (aiInsights?.outreachNote) {
    lines.push(``, `## Tailored Hiring Manager Outreach`, aiInsights.outreachNote);
  }

  lines.push(
    ``,
    `## Data Sources, Provenance & Methodology`,
    `- **Job Posting Provenance:** ${aiInsights?.jdProvenanceLabel || 'Direct user input / preset sample'}`,
    `- **Candidate Resume Provenance:** ${aiInsights?.resumeProvenanceLabel || 'Candidate master resume (local / Anna Storage)'}`,
    `- **Scoring Engine:** Deterministic RoleFit Engine v${methodology?.engineVersion || '1.0.7'} (negation-aware matching gives 0 credit to explicitly denied skills; fact-preserving bullet rewrites never fabricate work experience).`,
  );

  return `${lines.join('\n')}\n`;
}
