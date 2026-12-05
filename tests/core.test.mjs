import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  PRESET_SCENARIOS,
  analyzeMatch,
  applyVerifiedBulletRewrite,
  auditBullets,
  buildFactPreservingRewrite,
  buildScorecardMarkdown,
  exportAtsResume,
  extractLinkedInJobId,
  extractResumeSkillEvidence,
  isAuthWallOrInvalidJobContent,
  normalizeJobUrl,
  parseJobPayload,
  parseJobPosting,
  replaceBulletInResume,
  verifyFactPreservingRewrite,
} from '../src/core/index.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test('parseJobPosting extracts title, company, must-have vs preferred skills, JD line citations, and experience years', () => {
  const scenario = PRESET_SCENARIOS[0];
  const parsed = parseJobPosting(scenario.jdText);
  assert.equal(parsed.roleTitle, 'Senior Full-Stack Engineer, AI Agents');
  assert.equal(parsed.company, 'RunwayFlow');
  assert.equal(parsed.requiredYears, 5);
  const tsSkill = parsed.mustHaveSkills.find((s) => s.id === 'typescript');
  assert.ok(tsSkill);
  assert.ok(Array.isArray(tsSkill.jdLines) && tsSkill.jdLines.length > 0);
  assert.ok(parsed.mustHaveSkills.some((s) => s.id === 'ai-agents'));
  assert.ok(parsed.preferredSkills.some((s) => s.id === 'kubernetes' || s.id === 'cloudflare'));
});

test('explicitly denied skills receive strictly 0 match credit in match score and exported scorecard', () => {
  const jd = `
    # Senior Platform Engineer at AcmeCloud
    Requirements:
    - 4+ years of production experience with TypeScript, PostgreSQL, Kubernetes, and Terraform.
    - Experience with Snowflake data pipelines.
    Nice to have:
    - GraphQL and Redis experience.
  `;

  const baseResume = `
    # Taylor Kim
    taylor@example.com | https://github.com/taylorkim

    ## Experience
    - Built TypeScript backend services backed by PostgreSQL for 25k monthly users.

    ## Skills
    TypeScript, PostgreSQL
  `;

  const resumeWithDeniedSkills = `${baseResume}
    ## Notes
    - I do not have experience with Kubernetes or Terraform.
    - Have never used GraphQL, and zero experience with Snowflake (Redis: none).
  `;

  const baseResult = analyzeMatch({ resumeText: baseResume, jdText: jd });
  const deniedResult = analyzeMatch({ resumeText: resumeWithDeniedSkills, jdText: jd });

  // Denied skills must yield ZERO credit: hardSkills & mustHaveAlignment must not increase
  assert.equal(deniedResult.breakdown.hardSkills, baseResult.breakdown.hardSkills);
  assert.equal(deniedResult.breakdown.mustHaveAlignment, baseResult.breakdown.mustHaveAlignment);
  assert.ok(deniedResult.matchScore <= baseResult.matchScore);

  // Kubernetes and Terraform must NEVER appear in matched lists
  const matchedIds = new Set([
    ...deniedResult.keywords.matchedMustHave.map((s) => s.id),
    ...deniedResult.keywords.matchedPreferred.map((s) => s.id),
  ]);
  assert.equal(matchedIds.has('kubernetes'), false);
  assert.equal(matchedIds.has('terraform'), false);
  assert.equal(matchedIds.has('graphql'), false);
  assert.equal(matchedIds.has('redis'), false);
  assert.equal(deniedResult.keywords.matchedDynamic.includes('Snowflake'), false);

  // Confirmed skills remain matched
  assert.equal(matchedIds.has('typescript'), true);
  assert.equal(matchedIds.has('postgresql'), true);

  // Denied skills appear in missingMustHave with explicitlyDenied=true and in deniedSkills
  const k8sMissing = deniedResult.keywords.missingMustHave.find((s) => s.id === 'kubernetes');
  const tfMissing = deniedResult.keywords.missingMustHave.find((s) => s.id === 'terraform');
  assert.ok(k8sMissing?.explicitlyDenied);
  assert.ok(tfMissing?.explicitlyDenied);
  assert.ok(deniedResult.keywords.deniedSkills.some((s) => s.id === 'kubernetes'));
  assert.ok(deniedResult.keywords.deniedSkills.some((s) => s.id === 'terraform'));

  // Exported scorecard must NOT list Kubernetes or Terraform under Matched Must-Haves
  const scorecard = buildScorecardMarkdown(deniedResult);
  const matchedLine = scorecard.split('\n').find((l) => l.startsWith('- **Matched Must-Haves')) || '';
  assert.ok(!matchedLine.includes('Kubernetes'), `Matched line leaked denied skill: ${matchedLine}`);
  assert.ok(!matchedLine.includes('Terraform'), `Matched line leaked denied skill: ${matchedLine}`);
  assert.ok(scorecard.includes('Explicitly Denied in Resume — 0 Match Credit'));
  assert.ok(scorecard.includes('Kubernetes'));
  assert.ok(scorecard.includes('Terraform'));
});

test('mixed affirmative/negative clauses and benign phrases (zero-downtime) are parsed accurately', () => {
  const mixedResume = `
    # Alex Morgan
    alex@example.com

    ## Experience
    - Built zero-downtime Kubernetes deployments with no data loss using PostgreSQL and Docker.
    - Proficient in React and Node.js, but no experience with Terraform or Rust.
    - Worked with Python (no AWS or GraphQL experience).

    ## Skills I Do Not Have
    - Kafka
    - Golang
  `;
  const ev = extractResumeSkillEvidence(mixedResume);
  const affirmed = new Set(ev.affirmedSkills.map((s) => s.id));
  const denied = new Set(ev.deniedSkills.map((s) => s.id));

  assert.equal(affirmed.has('kubernetes'), true);
  assert.equal(affirmed.has('postgresql'), true);
  assert.equal(affirmed.has('docker'), true);
  assert.equal(affirmed.has('react'), true);
  assert.equal(affirmed.has('nodejs'), true);
  assert.equal(affirmed.has('python'), true);

  assert.equal(denied.has('terraform'), true);
  assert.equal(denied.has('rust'), true);
  assert.equal(denied.has('aws'), true);
  assert.equal(denied.has('graphql'), true);
  assert.equal(denied.has('kafka'), true);
  assert.equal(denied.has('go'), true);
  assert.equal(affirmed.has('terraform'), false);
  assert.equal(affirmed.has('aws'), false);

  // Advanced negation edge cases: Oxford comma, neither/nor, concessive clause, suffix paren, multi-line list
  const edgeResume = `
    # Sam Rivera
    ## Experience
    - Although I have no direct or hands-on experience with Kafka, I built Node.js APIs.
    - I have no Kubernetes, Terraform, or Rust experience.
    - Have used neither GraphQL nor Redis.
    - Docker (no production experience yet).
    Note: I do not have experience with the following tools:
    - Snowflake
    - Spark
  `;
  const edgeEv = extractResumeSkillEvidence(edgeResume);
  const edgeAffirmed = new Set(edgeEv.affirmedSkills.map((s) => s.id));
  const edgeDenied = new Set(edgeEv.deniedSkills.map((s) => s.id));
  assert.equal(edgeAffirmed.has('nodejs'), true);
  for (const deniedId of ['kafka', 'kubernetes', 'terraform', 'rust', 'graphql', 'redis', 'docker', 'snowflake', 'dbt']) {
    assert.equal(edgeDenied.has(deniedId), true, `Expected ${deniedId} to be explicitly denied`);
    assert.equal(edgeAffirmed.has(deniedId), false, `Expected ${deniedId} NOT to be affirmed`);
  }
  assert.equal(edgeEv.evaluateDynamicTerm('Snowflake').denied, true);
  assert.equal(edgeEv.evaluateDynamicTerm('Snowflake').affirmed, false);
});

test('fact-preserving bullet rewrites and guardrails never add unverified skills, numbers, or work experience', () => {
  const jd = `
    # Backend Engineer at CloudCorp
    Requirements:
    - Python, Kubernetes, GraphQL, CI/CD, and automated testing.
  `;
  const sourceResume = `
    # Casey Lin
    casey@example.com

    ## Experience
    - Worked on internal billing scripts in Python.
    - Helped with customer support documentation updates.

    ## Skills
    Python
  `;

  // 1. Deterministic fact-preserving rewrite preserves source facts strictly
  const origBullet = 'Worked on internal billing scripts in Python.';
  const safeRewrite = buildFactPreservingRewrite(origBullet);
  assert.ok(!/kubernetes|graphql|ci\/cd|monthly workflows|production reliability/i.test(safeRewrite));
  const safeCheck = verifyFactPreservingRewrite({
    originalBullet: origBullet,
    rewrittenBullet: safeRewrite,
    resumeText: sourceResume,
    jdText: jd,
  });
  assert.equal(safeCheck.valid, true, `Expected valid rewrite, got violations: ${safeCheck.violations}`);

  // 2. Guardrail blocks hallucinated missing skill injection
  const hallucinatedSkill = verifyFactPreservingRewrite({
    originalBullet: origBullet,
    rewrittenBullet: 'Developed internal billing scripts in Python leveraging Kubernetes.',
    resumeText: sourceResume,
    jdText: jd,
  });
  assert.equal(hallucinatedSkill.valid, false);

  // 3. Guardrail blocks fabricated metrics and workflows
  const hallucinatedOutcome = verifyFactPreservingRewrite({
    originalBullet: origBullet,
    rewrittenBullet: 'Developed internal billing scripts in Python, cutting manual turnaround by 45% across 120 monthly workflows.',
    resumeText: sourceResume,
    jdText: jd,
  });
  assert.equal(hallucinatedOutcome.valid, false);

  // 4. Guardrail blocks overstating collaborative role ("Helped with") as solo leadership
  const overstatedLeadership = verifyFactPreservingRewrite({
    originalBullet: 'Helped with customer support documentation updates.',
    rewrittenBullet: 'Architected and led enterprise customer support documentation platform.',
    resumeText: sourceResume,
    jdText: jd,
  });
  assert.equal(overstatedLeadership.valid, false);

  // 4b. Guardrail blocks subtle 2-word fabricated domain experience and cross-bullet skill grafting
  const subtleFabrication = verifyFactPreservingRewrite({
    originalBullet: origBullet,
    rewrittenBullet: 'Developed internal billing scripts in Python for financial compliance.',
    resumeText: sourceResume,
    jdText: jd,
  });
  assert.equal(subtleFabrication.valid, false);

  const crossRoleResume = `${sourceResume}\n- Deployed Docker containers for QA lab.\n`;
  const crossBulletGraft = verifyFactPreservingRewrite({
    originalBullet: origBullet,
    rewrittenBullet: 'Developed internal billing scripts in Python and Docker.',
    resumeText: crossRoleResume,
    jdText: jd,
  });
  assert.equal(crossBulletGraft.valid, false);

  // 5. applyVerifiedBulletRewrite blocks unsafe edits without modifying resumeText, and applies safe edits cleanly
  const blockedApply = applyVerifiedBulletRewrite({
    resumeText: sourceResume,
    originalBullet: origBullet,
    newBullet: 'Spearheaded Kubernetes billing microservices saving $200k annually.',
    jdText: jd,
  });
  assert.equal(blockedApply.blocked, true);
  assert.equal(blockedApply.replaced, false);
  assert.equal(blockedApply.resumeText, sourceResume);

  const safeApply = applyVerifiedBulletRewrite({
    resumeText: sourceResume,
    originalBullet: origBullet,
    newBullet: safeRewrite,
    jdText: jd,
  });
  assert.equal(safeApply.blocked, false);
  assert.equal(safeApply.replaced, true);

  // Applying a safe rewrite must NOT add any new skills that were absent from sourceResume
  const beforeSkills = extractResumeSkillEvidence(sourceResume).affirmedSkills.map((s) => s.id);
  const afterSkills = extractResumeSkillEvidence(safeApply.resumeText).affirmedSkills.map((s) => s.id);
  assert.deepEqual(afterSkills, beforeSkills);
});

test('normalizeJobUrl and extractLinkedInJobId handle all LinkedIn, Greenhouse, and Lever URL variants', () => {
  assert.equal(
    extractLinkedInJobId('https://www.linkedin.com/jobs/view/software-engineer-at-affirm-4479305237?trk=public'),
    '4479305237',
  );
  assert.equal(
    extractLinkedInJobId('https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4479190948'),
    '4479190948',
  );
  assert.equal(
    extractLinkedInJobId('https://uk.linkedin.com/jobs/search/?currentJobId=4476983365&keywords=engineer'),
    '4476983365',
  );

  const liNorm = normalizeJobUrl('linkedin.com/jobs/collections/recommended/?currentJobId=4479305237');
  assert.equal(liNorm.provider, 'linkedin');
  assert.equal(liNorm.jobId, '4479305237');
  assert.equal(liNorm.candidateFetchUrls[0], 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/4479305237');

  const ghNorm = normalizeJobUrl('https://boards.greenhouse.io/stripe/jobs/6182910');
  assert.equal(ghNorm.provider, 'greenhouse');
  assert.equal(ghNorm.candidateFetchUrls[0], 'https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6182910?content=true');

  const leverNorm = normalizeJobUrl('https://jobs.lever.co/linear/8f012345-6789-4abc-def0-1234567890ab');
  assert.equal(leverNorm.provider, 'lever');
  assert.ok(leverNorm.candidateFetchUrls[0].includes('api.lever.co/v0/postings/linear/'));
});

test('parseJobPayload parses LinkedIn guest HTML (including nested divs), JSON-LD JobPosting, and rejects login walls', () => {
  const sampleLinkedInGuestHtml = `
    <section class="top-card-layout">
      <a href="https://www.linkedin.com/jobs/view/senior-backend-engineer-at-acme-4479305237" class="topcard__link">
        <h2 class="top-card-layout__title">Senior Backend Engineer</h2>
      </a>
      <a class="topcard__org-name-link">Acme Cloud</a>
      <span class="topcard__flavor topcard__flavor--bullet">San Francisco, CA (Hybrid)</span>
    </section>
    <div class="show-more-less-html__markup relative overflow-hidden">
      <div>We are building resilient distributed payment infrastructure for global merchants.</div>
      <strong>What You'll Do</strong>
      <ul>
        <li>Architect low-latency TypeScript, Go, and PostgreSQL microservices handling 50k RPS.</li>
        <li>Partner with product and SRE teams to improve Kubernetes observability and CI/CD reliability.</li>
      </ul>
      <strong>Preferred Qualifications</strong>
      <ul>
        <li>Experience with Kafka, Terraform, and distributed tracing.</li>
      </ul>
    </div>
  `;

  const parsedLi = parseJobPayload({
    rawBody: sampleLinkedInGuestHtml,
    url: 'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4479305237',
  });
  assert.ok(parsedLi);
  assert.equal(parsedLi.roleTitle, 'Senior Backend Engineer');
  assert.equal(parsedLi.company, 'Acme Cloud');
  assert.equal(parsedLi.location, 'San Francisco, CA (Hybrid)');
  assert.equal(parsedLi.extractionMethod, 'linkedin_guest_api');
  assert.ok(parsedLi.jdText.includes('PostgreSQL'));
  assert.ok(parsedLi.jdText.includes('Kafka'));

  assert.equal(
    isAuthWallOrInvalidJobContent('Sign in to view more jobs on LinkedIn. Join LinkedIn today.', 'Sign In | LinkedIn'),
    true,
  );
  const rejected = parseJobPayload({
    rawBody: '<html><title>Sign In | LinkedIn</title><body>Sign in to view more jobs</body></html>',
    url: 'https://www.linkedin.com/jobs/collections/recommended/',
  });
  assert.equal(rejected, null);

  const jsonLdHtml = `
    <html><head>
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "JobPosting",
          "title": "Staff Product Manager, AI Platform",
          "hiringOrganization": { "@type": "Organization", "name": "VertexLabs" },
          "jobLocationType": "TELECOMMUTE",
          "description": "<p>Lead our AI platform roadmap across enterprise customers with 6+ years of product management experience, SQL analytics, A/B testing, and LLM evaluation workflows.</p>"
        }
      </script>
    </head><body></body></html>
  `;
  const parsedLd = parseJobPayload({ rawBody: jsonLdHtml, url: 'https://careers.vertexlabs.example/jobs/101' });
  assert.ok(parsedLd);
  assert.equal(parsedLd.roleTitle, 'Staff Product Manager, AI Platform');
  assert.equal(parsedLd.company, 'VertexLabs');
  assert.equal(parsedLd.extractionMethod, 'json_ld_jobposting');
});

test('auditBullets distinguishes strong quantified XYZ bullets from weak passive bullets', () => {
  const results = auditBullets(
    [
      'Reduced API p95 latency by 42% across 140k monthly active users by introducing Redis caching.',
      'Responsible for helping with backend API maintenance.',
    ],
    ['Redis'],
  );
  assert.equal(results.length, 2);
  assert.ok(results[0].score >= 80, `Expected high score, got ${results[0].score}`);
  assert.equal(results[0].hasMetric, true);
  assert.equal(results[0].hasStrongVerb, true);

  assert.ok(results[1].score < 50, `Expected low score, got ${results[1].score}`);
  assert.equal(results[1].hasWeakOpener, true);
  assert.equal(results[1].hasMetric, false);
});

test('analyzeMatch computes line-cited weighted ATS score and updates cleanly after bullet replacement', () => {
  const scenario = PRESET_SCENARIOS[0];
  const before = analyzeMatch({
    resumeText: scenario.resumeText,
    jdText: scenario.jdText,
  });
  assert.ok(before.matchScore >= 40 && before.matchScore <= 95);
  assert.ok(before.keywords.missingMustHave.length > 0);
  assert.ok(before.keywords.matchedMustHave.some((s) => s.resumeLines.length > 0 && s.jdLines.length > 0));
  assert.equal(before.methodology.engineVersion, '1.0.7');

  const weak = before.bulletAudits.find((b) => b.hasWeakOpener);
  assert.ok(weak);

  const updated = replaceBulletInResume(
    scenario.resumeText,
    weak.text,
    'Automated CI/CD and Playwright E2E pipelines with Next.js and WebSockets, cutting release regressions by 64%.',
  );
  assert.equal(updated.replaced, true);

  const after = analyzeMatch({
    resumeText: updated.resumeText,
    jdText: scenario.jdText,
  });
  assert.ok(after.matchScore > before.matchScore, `Expected ${after.matchScore} > ${before.matchScore}`);
});

test('exportAtsResume and buildScorecardMarkdown include citations and provenance sections', () => {
  const scenario = PRESET_SCENARIOS[1];
  const analysis = analyzeMatch({
    resumeText: scenario.resumeText,
    jdText: scenario.jdText,
  });
  const plain = exportAtsResume(scenario.resumeText, 'plain');
  assert.ok(!plain.includes('## '));
  const card = buildScorecardMarkdown(analysis, {
    executiveSummary: 'Strong PLG candidate.',
    jdProvenanceLabel: 'LinkedIn Jobs (#4479305237)',
    citations: [{ title: 'Affirm Engineering Blog', url: 'https://www.affirm.com/careers' }],
  });
  assert.ok(card.includes('ATS Match Scorecard'));
  assert.ok(card.includes('Strong PLG candidate.'));
  assert.ok(card.includes('Data Sources, Provenance & Methodology'));
  assert.ok(card.includes('https://www.affirm.com/careers'));
});

test('rolefit-engine Executa plugin handles describe (v1.0.7, 5 tools), health, negation-aware analyze_match, and extract_job_posting', async () => {
  const pluginPath = join(root, 'anna-app', 'executas', 'rolefit-engine', 'rolefit_engine_plugin.js');
  const scenario = PRESET_SCENARIOS[0];

  const mockJobServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`
      <html><head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "JobPosting",
            "title": "Senior Distributed Systems Engineer",
            "hiringOrganization": { "name": "OrbitDB" },
            "description": "<p>Build high-throughput TypeScript, Rust, PostgreSQL, and Kubernetes data services with 5+ years of production distributed systems experience.</p>"
          }
        </script>
      </head><body><h1>Senior Distributed Systems Engineer</h1></body></html>
    `);
  });

  await new Promise((resolve) => mockJobServer.listen(0, '127.0.0.1', resolve));
  const port = mockJobServer.address().port;

  try {
    const lines =
      [
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2.0' } }),
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'describe', params: {} }),
        JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'health', params: {} }),
        JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'invoke',
          params: {
            tool: 'analyze_match',
            arguments: {
              resumeText: `${scenario.resumeText}\n\nNote: I have no experience with Next.js or Kubernetes.`,
              jdText: scenario.jdText,
            },
          },
        }),
        JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'invoke',
          params: {
            tool: 'extract_job_posting',
            arguments: {
              url: `http://127.0.0.1:${port}/jobs/senior-distributed-systems-engineer`,
            },
          },
        }),
      ].join('\n') + '\n';

    const stdout = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [pluginPath], {
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      let out = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        out += chunk;
      });
      child.on('error', reject);
      child.on('close', () => resolve(out));
      child.stdin.end(lines);
    });

    const responses = stdout
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l));

    assert.equal(responses.length, 5);
    assert.equal(responses[0].error.code, -32601);
    assert.equal(responses[1].result.tools.length, 5);
    assert.equal(responses[1].result.version, '1.0.7');
    assert.equal(responses[1].result.name, 'rolefit-engine');
    assert.equal(responses[2].result.status, 'ok');
    assert.equal(responses[3].result.success, true);
    assert.ok(responses[3].result.data.matchScore > 40);
    assert.equal(
      responses[3].result.data.keywords.matchedMustHave.some((s) => s.id === 'nextjs'),
      false,
    );
    assert.ok(
      responses[3].result.data.keywords.deniedSkills.some((s) => s.id === 'nextjs'),
    );
    assert.equal(responses[4].result.success, true);
    assert.equal(responses[4].result.data.roleTitle, 'Senior Distributed Systems Engineer');
    assert.equal(responses[4].result.data.company, 'OrbitDB');
    assert.ok(responses[4].result.data.jdText.includes('Kubernetes'));
  } finally {
    mockJobServer.close();
  }
});
