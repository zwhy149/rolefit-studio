#!/usr/bin/env node
/**
 * rolefit-engine — Anna AI OS Executa stdio tool plugin (Node.js ESM)
 *
 * Protocol: JSON-RPC 2.0 over stdio (newline-delimited)
 * Methods : describe, invoke, health
 */

import readline from 'node:readline';
import {
  analyzeMatch,
  auditBullets,
  buildScorecardMarkdown,
  exportAtsResume,
  extractLinkedInJobId,
  normalizeJobUrl,
  parseJobPayload,
  parseJobPosting,
} from './vendor/core/index.js';

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'no-cache',
};

const MANIFEST = {
  name: 'rolefit-engine',
  display_name: 'RoleFit ATS & XYZ Resume Engine',
  version: '1.0.7',
  description:
    'Negation-aware ATS skill-gap scoring (0 credit for explicitly denied skills) with line-level citations, fact-preserving bullet rewrite verification, multi-board job URL extraction (LinkedIn, Greenhouse, Lever, Ashby, Workday), and parser-safe ATS export.',
  author: 'zwhy149',
  homepage: 'https://github.com/zwhy149/rolefit-studio',
  icon: '💼',
  category: 'productivity',
  license: 'MIT',
  tags: ['productivity', 'career', 'ats', 'resume', 'job-search', 'anna-app'],
  tools: [
    {
      name: 'analyze_match',
      description:
        'Score a candidate resume against a target job description (0-100), returning weighted ATS sub-scores, line-cited matched/missing must-have and preferred skills, XYZ bullet audits, and priority actions.',
      parameters: [
        {
          name: 'resumeText',
          type: 'string',
          description: 'Full candidate resume in Markdown or plain text.',
          required: true,
        },
        {
          name: 'jdText',
          type: 'string',
          description: 'Full target job description text.',
          required: true,
        },
        {
          name: 'roleTitle',
          type: 'string',
          description: 'Optional override for target role title.',
          required: false,
          default: '',
        },
        {
          name: 'company',
          type: 'string',
          description: 'Optional override for company name.',
          required: false,
          default: '',
        },
      ],
      timeout: 60,
      streaming: false,
    },
    {
      name: 'extract_job_posting',
      description:
        'Extract clean structured job title, company, location, JD markdown, and provenance metadata from a LinkedIn (/jobs/view, ?currentJobId=, /jobs/search), Greenhouse, Lever, Ashby, Workday, or company career URL.',
      parameters: [
        {
          name: 'url',
          type: 'string',
          description: 'Public job posting URL to extract.',
          required: true,
        },
      ],
      timeout: 45,
      streaming: false,
    },
    {
      name: 'parse_job_posting',
      description:
        'Extract structured role metadata, compensation hints, required years of experience, must-have skills, and bonus skills from a raw job description.',
      parameters: [
        {
          name: 'jdText',
          type: 'string',
          description: 'Raw job posting text or scraped markdown.',
          required: true,
        },
      ],
      timeout: 60,
      streaming: false,
    },
    {
      name: 'audit_bullets',
      description:
        'Audit resume experience bullets against the Google XYZ formula (action verb, measurable metric, concise length, cliche check, and JD keyword alignment).',
      parameters: [
        {
          name: 'resumeOrBullets',
          type: 'string',
          description: 'Full resume text or newline-separated bullet list.',
          required: true,
        },
        {
          name: 'targetKeywords',
          type: 'array',
          description: 'Optional list of target JD skill strings to check alignment against.',
          required: false,
          default: [],
        },
      ],
      timeout: 60,
      streaming: false,
    },
    {
      name: 'export_ats_resume',
      description:
        'Format a tailored resume into parser-safe plain text / Markdown, or compile a complete RoleFit ATS Match Scorecard Markdown report.',
      parameters: [
        {
          name: 'resumeText',
          type: 'string',
          description: 'Candidate resume text.',
          required: true,
        },
        {
          name: 'jdText',
          type: 'string',
          description: 'Optional job description text (when mode="scorecard").',
          required: false,
          default: '',
        },
        {
          name: 'mode',
          type: 'string',
          description: 'Export format: "markdown" | "plain" | "scorecard". Default: "markdown".',
          required: false,
          default: 'markdown',
        },
      ],
      timeout: 60,
      streaming: false,
    },
  ],
  runtime: {
    type: 'node',
    min_version: '18.0.0',
  },
};

async function fetchWithTimeout(url, timeoutMs = 14000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      headers: BROWSER_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function toolExtractJobPosting(args) {
  const rawUrl = String(args.url || '').trim();
  if (!rawUrl) throw new Error('url is required');

  let info = normalizeJobUrl(rawUrl);

  // Expand lnkd.in shortlinks first so LinkedIn jobId extraction works
  if (info.isShortLink) {
    try {
      const shortRes = await fetchWithTimeout(info.normalizedUrl, 10000);
      if (shortRes.url && shortRes.url !== info.normalizedUrl) {
        info = normalizeJobUrl(shortRes.url);
        info.originalUrl = rawUrl;
      }
    } catch {
      // Proceed with candidateFetchUrls
    }
  }

  // Handle LinkedIn search listing URLs without currentJobId by resolving top job card ID
  if (info.isSearchListing && info.guestSearchUrl) {
    try {
      const searchRes = await fetchWithTimeout(info.guestSearchUrl, 12000);
      if (searchRes.ok) {
        const searchHtml = await searchRes.text();
        const firstId =
          searchHtml.match(/jobPosting[:/](\d{6,15})/i)?.[1] ||
          extractLinkedInJobId(searchHtml);
        if (firstId) {
          const original = info.originalUrl;
          info = normalizeJobUrl(`https://www.linkedin.com/jobs/view/${firstId}/`);
          info.originalUrl = original;
        }
      }
    } catch {
      // Proceed with fallback candidates
    }
  }

  const errors = [];
  for (const candidateUrl of info.candidateFetchUrls) {
    try {
      const res = await fetchWithTimeout(candidateUrl, 14000);
      if (!res.ok) {
        errors.push(`HTTP ${res.status}`);
        continue;
      }
      const contentType = res.headers.get('content-type') || '';
      const rawBody = (await res.text()).slice(0, 450000);

      // If redirected to a URL containing a LinkedIn jobId we didn't have yet, re-normalize
      if (info.provider === 'linkedin' && !info.jobId && res.url) {
        const redirectedId = extractLinkedInJobId(res.url);
        if (redirectedId) {
          const guestRes = await fetchWithTimeout(
            `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${redirectedId}`,
            12000,
          );
          if (guestRes.ok) {
            const guestBody = await guestRes.text();
            const guestParsed = parseJobPayload({
              rawBody: guestBody,
              contentType: guestRes.headers.get('content-type') || '',
              url: res.url,
              norm: { ...info, jobId: redirectedId },
            });
            if (guestParsed?.jdText) {
              const structured = parseJobPosting(guestParsed.jdText, {
                roleTitle: guestParsed.roleTitle,
                company: guestParsed.company,
              });
              return {
                ...guestParsed,
                roleTitle: guestParsed.roleTitle || structured.roleTitle,
                company: guestParsed.company || structured.company,
                workMode: structured.workMode,
              };
            }
          }
        }
      }

      const parsed = parseJobPayload({
        rawBody,
        contentType,
        url: res.url || candidateUrl,
        norm: info,
      });
      if (parsed?.jdText) {
        const structured = parseJobPosting(parsed.jdText, {
          roleTitle: parsed.roleTitle,
          company: parsed.company,
        });
        return {
          ...parsed,
          roleTitle: parsed.roleTitle || structured.roleTitle,
          company: parsed.company || structured.company,
          workMode: structured.workMode,
        };
      }
      errors.push('authwall_or_unstructured');
    } catch (err) {
      errors.push(err.message || 'fetch_error');
    }
  }

  throw new Error(
    `Direct extraction incomplete for ${info.providerLabel} (${errors.join(', ') || 'no content'})`,
  );
}

async function toolAnalyzeMatch(args) {
  const resumeText = String(args.resumeText || '').trim();
  const jdText = String(args.jdText || '').trim();
  if (!resumeText) throw new Error('resumeText is required');
  if (!jdText) throw new Error('jdText is required');
  return analyzeMatch({
    resumeText,
    jdText,
    roleTitle: args.roleTitle || '',
    company: args.company || '',
  });
}

async function toolParseJobPosting(args) {
  const jdText = String(args.jdText || '').trim();
  if (!jdText) throw new Error('jdText is required');
  return parseJobPosting(jdText);
}

async function toolAuditBullets(args) {
  const raw = args.resumeOrBullets;
  if (!raw) throw new Error('resumeOrBullets is required');
  const keywords = Array.isArray(args.targetKeywords) ? args.targetKeywords.map(String) : [];
  if (Array.isArray(raw)) {
    return { bullets: auditBullets(raw, keywords) };
  }
  const text = String(raw).trim();
  const hasBulletMarkers = /^\s*(?:[-•*▪▸]|\d+\.)\s+/m.test(text);
  const input = hasBulletMarkers ? text : text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return { bullets: auditBullets(input, keywords) };
}

async function toolExportAtsResume(args) {
  const resumeText = String(args.resumeText || '').trim();
  if (!resumeText) throw new Error('resumeText is required');
  const mode = String(args.mode || 'markdown').toLowerCase();
  if (mode === 'scorecard') {
    const analysis = analyzeMatch({
      resumeText,
      jdText: String(args.jdText || 'General Role'),
    });
    return {
      mode: 'scorecard',
      content: buildScorecardMarkdown(analysis),
      matchScore: analysis.matchScore,
    };
  }
  return {
    mode: mode === 'plain' ? 'plain' : 'markdown',
    content: exportAtsResume(resumeText, mode === 'plain' ? 'plain' : 'markdown'),
  };
}

const TOOL_DISPATCH = {
  analyze_match: toolAnalyzeMatch,
  extract_job_posting: toolExtractJobPosting,
  parse_job_posting: toolParseJobPosting,
  audit_bullets: toolAuditBullets,
  export_ats_resume: toolExportAtsResume,
};

async function handleInvoke(params) {
  const tool = params.tool || params.method;
  const args =
    params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : params.args && typeof params.args === 'object'
        ? params.args
        : {};
  const fn = TOOL_DISPATCH[tool];
  if (!fn) {
    throw new Error(`unknown tool: ${JSON.stringify(tool)}`);
  }
  try {
    const data = await fn(args);
    return { success: true, data };
  } catch (err) {
    return { success: false, error: `${err.name}: ${err.message}` };
  }
}

const METHOD_DISPATCH = {
  describe: async () => MANIFEST,
  invoke: handleInvoke,
  health: async () => ({ status: 'ok', version: MANIFEST.version }),
};

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function main() {
  process.stderr.write(`[rolefit-engine] ${MANIFEST.display_name} v${MANIFEST.version} ready (node)\n`);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain = Promise.resolve();

  rl.on('line', (raw) => {
    const line = raw.trim();
    if (!line) return;
    chain = chain.then(async () => {
      let req;
      try {
        req = JSON.parse(line);
      } catch (err) {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `parse error: ${err.message}` } });
        return;
      }

      const reqId = req.id;
      const method = req.method;
      const params = req.params || {};
      const handler = METHOD_DISPATCH[method];
      if (!handler) {
        if (reqId !== undefined) {
          send({ jsonrpc: '2.0', id: reqId, error: { code: -32601, message: `method not found: ${method}` } });
        }
        return;
      }

      try {
        const result = await handler(params);
        send({ jsonrpc: '2.0', id: reqId, result });
      } catch (err) {
        if (reqId !== undefined) {
          send({ jsonrpc: '2.0', id: reqId, error: { code: -32000, message: err.message || String(err) } });
        }
      }
    });
  });
}

main();
