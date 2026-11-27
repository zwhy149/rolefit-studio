/**
 * Universal Job Posting URL Normalizer & Structured Extractor.
 * Zero external dependencies — runs identically in browser ESM and Anna Executa Node.js.
 *
 * Handles:
 *  - LinkedIn (/jobs/view/..., /jobs/collections/?currentJobId=..., /jobs/search/?currentJobId=...,
 *    /comm/jobs/view/..., regional subdomains, guest jobPosting API, and search pages)
 *  - Greenhouse (boards.greenhouse.io & job-boards.greenhouse.io -> boards-api JSON)
 *  - Lever (jobs.lever.co & jobs.eu.lever.co -> api.lever.co JSON)
 *  - Ashby, Workday, Indeed & generic career pages (JSON-LD JobPosting, OpenGraph, semantic HTML)
 */

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  bull: '•',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  copy: '©',
  reg: '®',
  trade: '™',
};

export function decodeHtmlEntities(input) {
  return String(input || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const code = parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (!Number.isNaN(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return full;
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, lower) ? HTML_ENTITIES[lower] : full;
  });
}

export function stripHtmlInline(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

export function htmlToCleanJobMarkdown(html) {
  let text = String(html || '');
  if (!text.trim()) return '';

  // Remove non-content blocks
  text = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|iframe|form|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n');

  // Preserve headings and standalone bold section titles
  text = text
    .replace(/<h[1-2]\b[^>]*>([\s\S]*?)<\/h[1-2]>/gi, (_, inner) => `\n\n## ${stripHtmlInline(inner)}\n\n`)
    .replace(/<h[3-6]\b[^>]*>([\s\S]*?)<\/h[3-6]>/gi, (_, inner) => `\n\n### ${stripHtmlInline(inner)}\n\n`)
    .replace(
      /(?:^|<br\s*\/?>|<\/p>|<\/div>|<\/ul>)\s*<(?:strong|b)\b[^>]*>([\s\S]{3,80}?)<\/(?:strong|b)>\s*(?=<br\s*\/?>|<ul|<p|<div|$)/gi,
      (_, inner) => {
        const clean = stripHtmlInline(inner).replace(/:$/, '');
        return clean ? `\n\n## ${clean}\n` : '';
      },
    );

  // Preserve list items and line breaks
  text = text
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${stripHtmlInline(inner)}`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|tr|blockquote)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ');

  text = decodeHtmlEntities(text);

  // Normalize whitespace & clean lines
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());

  const compacted = [];
  let blankRun = 0;
  for (const line of lines) {
    if (!line) {
      blankRun += 1;
      if (blankRun <= 1 && compacted.length > 0) compacted.push('');
      continue;
    }
    blankRun = 0;
    compacted.push(line);
  }

  return compacted.join('\n').trim();
}

export function extractBalancedElementByClass(html, classSubstring, tagName = 'div') {
  const src = String(html || '');
  const openTagRegex = new RegExp(
    `<${tagName}\\b[^>]*class=["'][^"']*${classSubstring.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"']*["'][^>]*>`,
    'i',
  );
  const match = openTagRegex.exec(src);
  if (!match) return '';

  const contentStart = match.index + match[0].length;
  const tagScanner = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, 'gi');
  tagScanner.lastIndex = contentStart;

  let depth = 1;
  let tok;
  while ((tok = tagScanner.exec(src)) !== null) {
    const fullTag = tok[0];
    const isClosing = tok[1] === '/';
    const isSelfClosing = !isClosing && /\/\s*>$/.test(fullTag);
    if (isClosing) {
      depth -= 1;
      if (depth === 0) {
        return src.slice(contentStart, tok.index);
      }
    } else if (!isSelfClosing) {
      depth += 1;
    }
  }
  return src.slice(contentStart, Math.min(src.length, contentStart + 25000));
}

export function extractLinkedInJobId(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return null;

  try {
    const parsed = new URL(/^https?:\/\//i.test(str) ? str : `https://${str}`);
    const currentJobId =
      parsed.searchParams.get('currentJobId') ||
      parsed.searchParams.get('jobId') ||
      parsed.searchParams.get('trkInfo');
    if (currentJobId && /^\d{6,15}$/.test(currentJobId.trim())) {
      return currentJobId.trim();
    }

    const path = decodeURIComponent(parsed.pathname || '');
    const viewSlugMatch = path.match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{6,15})(?:\/|$)/i);
    if (viewSlugMatch) return viewSlugMatch[1];

    const commMatch = path.match(/\/comm\/jobs\/view\/(\d{6,15})(?:\/|$)/i);
    if (commMatch) return commMatch[1];

    const guestMatch = path.match(/\/jobs-guest\/jobs\/api\/jobPosting\/(\d{6,15})(?:\/|$)/i);
    if (guestMatch) return guestMatch[1];
  } catch {
    // Fall back to regex on raw string
  }

  const urnMatch = str.match(/jobPosting[:/](\d{6,15})/i);
  if (urnMatch) return urnMatch[1];

  const paramMatch = str.match(/[?&]currentJobId=(\d{6,15})\b/i);
  if (paramMatch) return paramMatch[1];

  const viewMatch = str.match(/\/jobs\/view\/(?:[^/?#\s]*?-)?(\d{6,15})(?:[/?#]|$)/i);
  if (viewMatch) return viewMatch[1];

  return null;
}

export function normalizeJobUrl(rawInput) {
  let trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a valid job posting URL.');
  }
  if (!/^https?:\/\//i.test(trimmed) && /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format. Please enter a full https:// job link.');
  }

  if (!/^https?:$/i.test(parsed.protocol)) {
    throw new Error('Only http:// and https:// job links are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname || '';

  // 1. LinkedIn & lnkd.in
  if (host === 'lnkd.in' || host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
    const jobId = extractLinkedInJobId(trimmed);
    let slugHints = '';
    const slugMatch = pathname.match(/\/jobs\/view\/([a-z0-9-]+)-\d{6,15}/i);
    if (slugMatch) {
      slugHints = slugMatch[1].replace(/-/g, ' ').trim();
    } else if (parsed.searchParams.get('keywords')) {
      slugHints = parsed.searchParams.get('keywords').trim();
    }

    if (jobId) {
      const guestApiUrl = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`;
      const canonicalViewUrl = `https://www.linkedin.com/jobs/view/${jobId}/`;
      return {
        originalUrl: trimmed,
        normalizedUrl: trimmed,
        canonicalUrl: slugMatch ? `https://www.linkedin.com${pathname}` : canonicalViewUrl,
        provider: 'linkedin',
        providerLabel: 'LinkedIn Jobs',
        jobId,
        slugHints,
        isShortLink: false,
        isSearchListing: false,
        candidateFetchUrls: [guestApiUrl, canonicalViewUrl],
      };
    }

    // LinkedIn search URL without currentJobId (e.g. /jobs/search/?keywords=...)
    if (/\/jobs\/search/i.test(pathname)) {
      const keywords = parsed.searchParams.get('keywords') || '';
      const location = parsed.searchParams.get('location') || '';
      const qs = new URLSearchParams();
      if (keywords) qs.set('keywords', keywords);
      if (location) qs.set('location', location);
      qs.set('start', '0');
      const guestSearchUrl = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${qs.toString()}`;
      return {
        originalUrl: trimmed,
        normalizedUrl: trimmed,
        canonicalUrl: trimmed,
        provider: 'linkedin',
        providerLabel: 'LinkedIn Jobs',
        jobId: null,
        slugHints: `${keywords} ${location}`.trim(),
        isShortLink: false,
        isSearchListing: true,
        guestSearchUrl,
        candidateFetchUrls: [guestSearchUrl, trimmed],
      };
    }

    return {
      originalUrl: trimmed,
      normalizedUrl: trimmed,
      canonicalUrl: trimmed,
      provider: 'linkedin',
      providerLabel: 'LinkedIn Jobs',
      jobId: null,
      slugHints,
      isShortLink: host === 'lnkd.in',
      isSearchListing: false,
      candidateFetchUrls: [trimmed],
    };
  }

  // 2. Greenhouse
  if (host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io' || host.endsWith('.greenhouse.io')) {
    const ghMatch = pathname.match(/^\/([^/]+)\/jobs\/(\d+)/i);
    const ghJid = parsed.searchParams.get('gh_jid');
    if (ghMatch) {
      const [, board, jobId] = ghMatch;
      const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${jobId}?content=true`;
      return {
        originalUrl: trimmed,
        normalizedUrl: trimmed,
        canonicalUrl: trimmed,
        provider: 'greenhouse',
        providerLabel: 'Greenhouse ATS',
        board,
        jobId,
        slugHints: board,
        candidateFetchUrls: [apiUrl, trimmed],
      };
    }
    if (ghJid && pathname.split('/').filter(Boolean)[0]) {
      const board = pathname.split('/').filter(Boolean)[0];
      const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${ghJid}?content=true`;
      return {
        originalUrl: trimmed,
        normalizedUrl: trimmed,
        canonicalUrl: trimmed,
        provider: 'greenhouse',
        providerLabel: 'Greenhouse ATS',
        board,
        jobId: ghJid,
        slugHints: board,
        candidateFetchUrls: [apiUrl, trimmed],
      };
    }
  }

  // 3. Lever
  if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co') {
    const leverMatch = pathname.match(/^\/([^/]+)\/([0-9a-fA-F-]{16,})/);
    if (leverMatch) {
      const [, site, jobId] = leverMatch;
      const apiHost = host.includes('.eu.') ? 'api.eu.lever.co' : 'api.lever.co';
      const apiUrl = `https://${apiHost}/v0/postings/${site}/${jobId}?mode=json`;
      return {
        originalUrl: trimmed,
        normalizedUrl: trimmed,
        canonicalUrl: `https://${host}/${site}/${jobId}`,
        provider: 'lever',
        providerLabel: 'Lever ATS',
        board: site,
        jobId,
        slugHints: site,
        candidateFetchUrls: [apiUrl, trimmed],
      };
    }
  }

  // 4. Ashby
  if (host === 'jobs.ashbyhq.com') {
    const parts = pathname.split('/').filter(Boolean);
    return {
      originalUrl: trimmed,
      normalizedUrl: trimmed,
      canonicalUrl: trimmed,
      provider: 'ashby',
      providerLabel: 'Ashby ATS',
      board: parts[0] || '',
      jobId: parts[1] || null,
      slugHints: decodeURIComponent(parts[0] || ''),
      candidateFetchUrls: [trimmed],
    };
  }

  // 5. Workday
  if (host.endsWith('.myworkdayjobs.com')) {
    const slugHints = pathname
      .split('/')
      .pop()
      ?.replace(/_[A-Za-z0-9-]+$/, '')
      .replace(/[-_]/g, ' ') || '';
    // Construct Workday CXS JSON endpoint when standard /job/... path is present
    const candidateFetchUrls = [trimmed];
    const wdMatch = pathname.match(/^(?:\/[a-z]{2}-[A-Z]{2})?\/([^/]+)(\/job\/.+)$/);
    if (wdMatch) {
      const tenant = host.split('.')[0];
      const [, site, jobPath] = wdMatch;
      candidateFetchUrls.unshift(`https://${host}/wday/cxs/${tenant}/${site}${jobPath}`);
    }
    return {
      originalUrl: trimmed,
      normalizedUrl: trimmed,
      canonicalUrl: trimmed,
      provider: 'workday',
      providerLabel: 'Workday Careers',
      jobId: null,
      slugHints,
      candidateFetchUrls,
    };
  }

  // 6. Generic Career URL
  const pathWords = pathname
    .split('/')
    .filter(Boolean)
    .pop()
    ?.replace(/[-_]/g, ' ')
    .replace(/\.[a-z0-9]+$/i, '') || '';

  return {
    originalUrl: trimmed,
    normalizedUrl: trimmed,
    canonicalUrl: trimmed,
    provider: 'career_page',
    providerLabel: host.replace(/^www\./, ''),
    jobId: null,
    slugHints: pathWords,
    candidateFetchUrls: [trimmed],
  };
}

const AUTHWALL_PATTERNS = [
  /sign\s+in\s+to\s+view\s+more\s+jobs/i,
  /join\s+linkedin\s+to\s+see/i,
  /authwall/i,
  /uas\/login/i,
  /enable\s+javascript\s+and\s+cookies\s+to\s+continue/i,
  /attention\s+required!\s*\|\s*cloudflare/i,
  /verify\s+you\s+are\s+human/i,
  /access\s+to\s+this\s+page\s+has\s+been\s+denied/i,
  /^just\s+a\s+moment\.{0,3}$/im,
];

export function isAuthWallOrInvalidJobContent(text, title = '') {
  const clean = String(text || '').trim();
  const combined = `${title}\n${clean}`;
  if (clean.length < 110) return true;

  const hasJobSignals =
    /\b(responsibilities|requirements|qualifications|experience|what\s+you|about\s+the\s+role|about\s+us|skills|benefits|engineer|manager|designer|analyst|developer|director|specialist)\b/i.test(
      clean,
    );

  for (const pattern of AUTHWALL_PATTERNS) {
    if (pattern.test(combined) && clean.length < 900 && !hasJobSignals) {
      return true;
    }
  }

  if (/^(sign\s+in|log\s+in)\s*[|\-–]\s*linkedin/i.test(String(title || '').trim()) && !hasJobSignals) {
    return true;
  }

  return false;
}

function findJobPostingInJsonLdNode(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findJobPostingInJsonLdNode(item);
      if (hit) return hit;
    }
    return null;
  }
  const typeVal = node['@type'];
  const isJob =
    typeVal === 'JobPosting' ||
    (Array.isArray(typeVal) && typeVal.includes('JobPosting'));
  if (isJob) return node;

  if (Array.isArray(node['@graph'])) {
    return findJobPostingInJsonLdNode(node['@graph']);
  }
  return null;
}

export function extractJsonLdJobPosting(html) {
  const src = String(html || '');
  const scriptRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(src)) !== null) {
    const rawJson = decodeHtmlEntities(match[1]).trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const jobNode = findJobPostingInJsonLdNode(parsed);
      if (jobNode && (jobNode.description || jobNode.title)) {
        const title = stripHtmlInline(jobNode.title || jobNode.name || '');
        const company = stripHtmlInline(
          typeof jobNode.hiringOrganization === 'string'
            ? jobNode.hiringOrganization
            : jobNode.hiringOrganization?.name || '',
        );

        let location = '';
        const locNode = Array.isArray(jobNode.jobLocation) ? jobNode.jobLocation[0] : jobNode.jobLocation;
        const addr = locNode?.address;
        if (typeof addr === 'string') {
          location = stripHtmlInline(addr);
        } else if (addr && typeof addr === 'object') {
          location = [addr.addressLocality, addr.addressRegion, addr.addressCountry]
            .map((x) => (typeof x === 'object' ? x?.name : x))
            .filter(Boolean)
            .join(', ');
        }
        if (/TELECOMMUTE/i.test(String(jobNode.jobLocationType || ''))) {
          location = location ? `${location} (Remote)` : 'Remote';
        }

        const bodyMd = htmlToCleanJobMarkdown(jobNode.description || '');
        if (bodyMd.length >= 100) {
          return {
            roleTitle: title,
            company,
            location,
            employmentType: Array.isArray(jobNode.employmentType)
              ? jobNode.employmentType.join(', ')
              : String(jobNode.employmentType || ''),
            datePosted: String(jobNode.datePosted || ''),
            bodyMd,
            extractionMethod: 'json_ld_jobposting',
          };
        }
      }
    } catch {
      // Ignore malformed JSON-LD block and inspect next script
    }
  }
  return null;
}

export function parseLinkedInGuestHtml(html, fallbackJobId = null) {
  const src = String(html || '');
  if (!src.trim()) return null;

  const titleMatch =
    src.match(/<h[12]\b[^>]*class=["'][^"']*top-card-layout__title[^"']*["'][^>]*>([\s\S]*?)<\/h[12]>/i) ||
    src.match(/<h1\b[^>]*class=["'][^"']*topcard__title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const roleTitle = titleMatch ? stripHtmlInline(titleMatch[1]) : '';

  const orgLinkMatch = src.match(
    /<a\b[^>]*class=["'][^"']*topcard__org-name-link[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
  );
  const orgSpanMatch = src.match(
    /<span\b[^>]*class=["'][^"']*topcard__flavor["'][^>]*>([\s\S]*?)<\/span>/i,
  );
  const company = orgLinkMatch
    ? stripHtmlInline(orgLinkMatch[1])
    : orgSpanMatch
      ? stripHtmlInline(orgSpanMatch[1])
      : '';

  const locMatch = src.match(
    /<span\b[^>]*class=["'][^"']*topcard__flavor--bullet[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
  );
  const location = locMatch ? stripHtmlInline(locMatch[1]) : '';

  const canonicalMatch = src.match(
    /<a\b[^>]*href=["'](https:\/\/[a-z.]*linkedin\.com\/jobs\/view\/[^"'?#]+)["'][^>]*class=["'][^"']*topcard__link/i,
  ) || src.match(
    /<a\b[^>]*class=["'][^"']*topcard__link[^"']*["'][^>]*href=["'](https:\/\/[a-z.]*linkedin\.com\/jobs\/view\/[^"'?#]+)["']/i,
  );
  const canonicalUrl = canonicalMatch
    ? canonicalMatch[1]
    : fallbackJobId
      ? `https://www.linkedin.com/jobs/view/${fallbackJobId}/`
      : '';

  const markupHtml =
    extractBalancedElementByClass(src, 'show-more-less-html__markup', 'div') ||
    extractBalancedElementByClass(src, 'description__text', 'div') ||
    extractBalancedElementByClass(src, 'decorated-job-posting__details', 'div');

  const bodyMd = htmlToCleanJobMarkdown(markupHtml);
  if (!bodyMd || bodyMd.length < 100) return null;

  // Extract LinkedIn job criteria items (Seniority level, Employment type, Job function, Industries)
  const criteria = {};
  const critRegex =
    /<li\b[^>]*class=["'][^"']*description__job-criteria-item[^"']*["'][^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>[\s\S]*?<\/li>/gi;
  let cm;
  while ((cm = critRegex.exec(src)) !== null) {
    const key = stripHtmlInline(cm[1]).toLowerCase();
    const val = stripHtmlInline(cm[2]);
    if (key && val) criteria[key] = val;
  }

  return {
    roleTitle,
    company,
    location,
    canonicalUrl,
    seniorityLevel: criteria['seniority level'] || '',
    employmentType: criteria['employment type'] || '',
    industries: criteria['industries'] || '',
    bodyMd,
    extractionMethod: 'linkedin_guest_api',
  };
}

function formatStructuredJdHeader({ roleTitle, company, location, employmentType, seniorityLevel, bodyMd }) {
  const headerLines = [];
  if (roleTitle && company) {
    headerLines.push(`# ${roleTitle} at ${company}`);
  } else if (roleTitle) {
    headerLines.push(`# ${roleTitle}`);
  }
  if (company) headerLines.push(`Company: ${company}`);
  const metaParts = [location, employmentType, seniorityLevel].filter(Boolean);
  if (metaParts.length > 0) {
    headerLines.push(`Location & Role Info: ${metaParts.join(' · ')}`);
  }
  if (headerLines.length === 0) return bodyMd;
  return `${headerLines.join('\n')}\n\n${bodyMd}`.trim();
}

export function parseJobPayload({ rawBody, contentType = '', url = '', norm = null }) {
  const info = norm || normalizeJobUrl(url || 'https://example.com');
  const bodyStr = String(rawBody || '').trim();
  if (!bodyStr) return null;

  const looksJson =
    contentType.includes('application/json') ||
    (bodyStr.startsWith('{') && bodyStr.endsWith('}'));

  // 1. JSON APIs (Greenhouse, Lever, Workday CXS)
  if (looksJson) {
    try {
      const json = JSON.parse(bodyStr);

      // Greenhouse API response
      if (json.title && (json.content || json.departments)) {
        const decodedHtml = decodeHtmlEntities(json.content || '');
        const bodyMd = htmlToCleanJobMarkdown(decodedHtml);
        if (bodyMd.length >= 80) {
          const roleTitle = String(json.title || '').trim();
          const company = String(json.company_name || info.board || '').trim();
          const location = String(json.location?.name || '').trim();
          return {
            roleTitle,
            company,
            location,
            jdText: formatStructuredJdHeader({ roleTitle, company, location, bodyMd }),
            sourceUrl: json.absolute_url || info.canonicalUrl || url,
            originalUrl: info.originalUrl,
            provider: 'greenhouse',
            providerLabel: 'Greenhouse ATS',
            jobId: String(json.id || info.jobId || ''),
            extractionMethod: 'greenhouse_json_api',
            verifiedAt: new Date().toISOString(),
          };
        }
      }

      // Lever API response
      if (json.text && (json.descriptionPlain || json.description || Array.isArray(json.lists))) {
        const roleTitle = String(json.text || '').trim();
        const company = String(info.board || '').trim();
        const location = String(json.categories?.location || json.workplaceType || '').trim();
        const employmentType = String(json.categories?.commitment || '').trim();
        const sections = [];
        if (json.descriptionPlain) {
          sections.push(String(json.descriptionPlain).trim());
        } else if (json.description) {
          sections.push(htmlToCleanJobMarkdown(json.description));
        }
        if (Array.isArray(json.lists)) {
          for (const lst of json.lists) {
            if (lst?.text) sections.push(`## ${stripHtmlInline(lst.text)}`);
            if (lst?.content) sections.push(htmlToCleanJobMarkdown(lst.content));
          }
        }
        if (json.additionalPlain) {
          sections.push(String(json.additionalPlain).trim());
        }
        const bodyMd = sections.filter(Boolean).join('\n\n').trim();
        if (bodyMd.length >= 80) {
          return {
            roleTitle,
            company,
            location,
            employmentType,
            jdText: formatStructuredJdHeader({ roleTitle, company, location, employmentType, bodyMd }),
            sourceUrl: json.hostedUrl || info.canonicalUrl || url,
            originalUrl: info.originalUrl,
            provider: 'lever',
            providerLabel: 'Lever ATS',
            jobId: String(json.id || info.jobId || ''),
            extractionMethod: 'lever_json_api',
            verifiedAt: new Date().toISOString(),
          };
        }
      }

      // Workday CXS JSON response
      if (json.jobPostingInfo?.jobDescription) {
        const jp = json.jobPostingInfo;
        const roleTitle = String(jp.title || '').trim();
        const company = String(json.hiringOrganization?.name || info.providerLabel || '').trim();
        const location = String(jp.location || '').trim();
        const employmentType = String(jp.timeType || '').trim();
        const bodyMd = htmlToCleanJobMarkdown(jp.jobDescription);
        if (bodyMd.length >= 80) {
          return {
            roleTitle,
            company,
            location,
            employmentType,
            jdText: formatStructuredJdHeader({ roleTitle, company, location, employmentType, bodyMd }),
            sourceUrl: jp.externalUrl || info.canonicalUrl || url,
            originalUrl: info.originalUrl,
            provider: 'workday',
            providerLabel: 'Workday Careers',
            jobId: String(jp.jobReqId || info.jobId || ''),
            extractionMethod: 'workday_cxs_api',
            verifiedAt: new Date().toISOString(),
          };
        }
      }
    } catch {
      // Fall through to HTML/text parsing
    }
  }

  // 2. LinkedIn Guest API / Public View HTML
  if (info.provider === 'linkedin' || /top-card-layout__title|show-more-less-html__markup/i.test(bodyStr)) {
    const li = parseLinkedInGuestHtml(bodyStr, info.jobId);
    if (li && !isAuthWallOrInvalidJobContent(li.bodyMd, li.roleTitle)) {
      return {
        roleTitle: li.roleTitle,
        company: li.company,
        location: li.location,
        employmentType: li.employmentType,
        seniorityLevel: li.seniorityLevel,
        jdText: formatStructuredJdHeader(li),
        sourceUrl: li.canonicalUrl || info.canonicalUrl || url,
        originalUrl: info.originalUrl,
        provider: 'linkedin',
        providerLabel: 'LinkedIn Jobs',
        jobId: info.jobId || extractLinkedInJobId(li.canonicalUrl) || '',
        extractionMethod: li.extractionMethod,
        verifiedAt: new Date().toISOString(),
      };
    }
  }

  // 3. Schema.org JSON-LD JobPosting (works on LinkedIn /jobs/view, Ashby, SmartRecruiters, etc.)
  const jsonLd = extractJsonLdJobPosting(bodyStr);
  if (jsonLd && !isAuthWallOrInvalidJobContent(jsonLd.bodyMd, jsonLd.roleTitle)) {
    return {
      roleTitle: jsonLd.roleTitle,
      company: jsonLd.company,
      location: jsonLd.location,
      employmentType: jsonLd.employmentType,
      jdText: formatStructuredJdHeader(jsonLd),
      sourceUrl: info.canonicalUrl || url,
      originalUrl: info.originalUrl,
      provider: info.provider,
      providerLabel: info.providerLabel,
      jobId: info.jobId || '',
      extractionMethod: jsonLd.extractionMethod,
      verifiedAt: new Date().toISOString(),
    };
  }

  // 4. Generic HTML or pre-extracted text (e.g. anna.web.fetch page.content)
  const hasHtmlTags = /<(?:html|body|div|p|ul|li|h1|h2|section|article|main)\b/i.test(bodyStr);
  let pageTitle = '';
  if (hasHtmlTags) {
    const ogTitle =
      bodyStr.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
      bodyStr.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
      '';
    pageTitle = stripHtmlInline(ogTitle)
      .replace(/\s*[|\-–—]\s*(?:LinkedIn|Greenhouse|Lever|Ashby|Indeed).*$/i, '')
      .trim();
  }

  // Prefer <main> or <article> when full HTML document is supplied
  let mainSlice = bodyStr;
  if (hasHtmlTags) {
    const mainMatch =
      bodyStr.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
      bodyStr.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1];
    if (mainMatch && mainMatch.length > 250) {
      mainSlice = mainMatch;
    }
  }

  const cleanText = hasHtmlTags ? htmlToCleanJobMarkdown(mainSlice) : bodyStr;
  if (isAuthWallOrInvalidJobContent(cleanText, pageTitle)) {
    return null;
  }

  let roleTitle = pageTitle;
  let company = '';
  if (roleTitle.includes(' at ')) {
    const [r, c] = roleTitle.split(/\s+at\s+/i);
    roleTitle = r.trim();
    company = c.split(/[|—–-]/)[0].trim();
  }

  return {
    roleTitle,
    company,
    location: '',
    jdText: formatStructuredJdHeader({ roleTitle, company, bodyMd: cleanText }),
    sourceUrl: info.canonicalUrl || url,
    originalUrl: info.originalUrl,
    provider: info.provider,
    providerLabel: info.providerLabel,
    jobId: info.jobId || '',
    extractionMethod: hasHtmlTags ? 'semantic_html_parser' : 'anna_web_fetch_text',
    verifiedAt: new Date().toISOString(),
  };
}
