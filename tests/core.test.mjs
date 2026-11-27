import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  PRESET_SCENARIOS,
  analyzeMatch,
  auditBullets,
  buildScorecardMarkdown,
  exportAtsResume,
  extractLinkedInJobId,
  isAuthWallOrInvalidJobContent,
  normalizeJobUrl,
  parseJobPayload,
  parseJobPosting,
  replaceBulletInResume,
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

  // Authwall must be rejected
  assert.equal(
    isAuthWallOrInvalidJobContent('Sign in to view more jobs on LinkedIn. Join LinkedIn today.', 'Sign In | LinkedIn'),
    true,
  );
  const rejected = parseJobPayload({
    rawBody: '<html><title>Sign In | LinkedIn</title><body>Sign in to view more jobs</body></html>',
    url: 'https://www.linkedin.com/jobs/collections/recommended/',
  });
  assert.equal(rejected, null);

  // Schema.org JSON-LD JobPosting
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
  assert.equal(before.methodology.engineVersion, '1.0.6');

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

test('rolefit-engine Executa plugin handles describe (5 tools), health, analyze_match, and extract_job_posting over stdio JSON-RPC', async () => {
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
              resumeText: scenario.resumeText,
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
    assert.equal(responses[1].result.version, '1.0.6');
    assert.equal(responses[1].result.name, 'rolefit-engine');
    assert.equal(responses[2].result.status, 'ok');
    assert.equal(responses[3].result.success, true);
    assert.ok(responses[3].result.data.matchScore > 40);
    assert.equal(responses[4].result.success, true);
    assert.equal(responses[4].result.data.roleTitle, 'Senior Distributed Systems Engineer');
    assert.equal(responses[4].result.data.company, 'OrbitDB');
    assert.ok(responses[4].result.data.jdText.includes('Kubernetes'));
  } finally {
    mockJobServer.close();
  }
});
