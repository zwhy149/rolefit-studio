/**
 * Deterministic ATS Match, Negation-Aware Resume Skill Evidence,
 * Job Posting Parser, XYZ Bullet Diagnostics & Fact-Preserving Rewrite Verifier.
 * Zero external dependencies — runs identically in browser ESM and Anna Executa Node.js.
 */

import {
  BUZZWORD_CLICHES,
  SECTION_PATTERNS,
  SKILL_CATALOG,
  STRONG_ACTION_VERBS,
  WEAK_OPENERS,
} from './taxonomy.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAliasRegex(alias) {
  const escaped = escapeRegex(alias.trim());
  const startsWord = /^[A-Za-z0-9]/.test(alias);
  const endsWord = /[A-Za-z0-9]$/.test(alias);
  const prefix = startsWord ? '(?:^|[^A-Za-z0-9_+#.])' : '(?:^|\\s|[([,/|-])';
  const suffix = endsWord ? '(?=$|[^A-Za-z0-9_+#])' : '(?=$|\\s|[)\\].,;/|-])';
  return new RegExp(`${prefix}(${escaped})${suffix}`, 'i');
}

const COMPILED_SKILLS = SKILL_CATALOG.map((item) => ({
  ...item,
  matchers: item.aliases.map((alias) => ({ alias, regex: buildAliasRegex(alias) })),
}));

// Benign phrases that contain "no"/"zero"/"not"/"without" but do NOT negate skills.
const BENIGN_NEGATION_PHRASES = [
  /\bnot\s+only\b/gi,
  /\bnot\s+limited\s+to\b/gi,
  /\b(?:zero|no|without)[\s-]+(?:downtime|data\s+loss|regressions?|outages?|errors?|bugs?|latency\s+spikes?|touch|trust|copy|knowledge\s+proofs?)\b/gi,
  /\b(?:no|low)[\s-]+code\b/gi,
  /\bnon[\s-]+(?:blocking|functional|profit|prod|production|relational|trivial|linear)\b/gi,
  /\bno\s+matter\b/gi,
];

function sanitizeBenignPhrases(text) {
  let out = String(text || '');
  for (const rx of BENIGN_NEGATION_PHRASES) {
    out = out.replace(rx, (m) => ' '.repeat(m.length));
  }
  return out;
}

// Section headers that explicitly enumerate missing/denied skills.
const NEGATED_SECTION_HEADER_REGEX =
  /^(?:skills?\s+(?:i\s+)?(?:do\s+not|don't)\s+have|not\s+experienced\s+(?:with|in)|no\s+experience(?:\s+(?:with|in))?|missing\s+skills?|skill\s+gaps?|gaps?(?:\s*(?:&|and)\s*limitations?)?|limitations?|unfamiliar(?:\s+with)?|excluded\s+skills?|technologies?\s+not\s+used|what\s+i\s+(?:do\s+not|don't)\s+(?:know|have)|未掌握(?:技能)?|无经验(?:技能)?|待学习(?:技能)?)$/i;

// Forward negation triggers: negate skills appearing AFTER the trigger within the same clause.
const FORWARD_NEGATION_PATTERNS = [
  /\b(?:no|zero|without|lack(?:s|ing)?|lacked|(?:little|limited|minimal)\s+(?:to|or)\s+no)\s+(?:(?:prior|direct|hands-on|production|commercial|professional|real-world|practical|relevant|work|formal|working|previous|active|actual|any|or|and)\s+){0,3}(?:experience|background|exposure|knowledge|familiarity|proficiency|expertise|skills?|training|history)\b/i,
  /\b(?:do|does|did)\s+not\s+(?:currently\s+|yet\s+)?(?:have|possess|know|use|work\s+with|include|hold|claim)\b/i,
  /\b(?:don't|doesn't|didn't)\s+(?:currently\s+|yet\s+)?(?:have|possess|know|use|work\s+with|include|hold|claim)\b/i,
  /\b(?:have|has)\s+(?:not|never)\s+(?:yet\s+)?(?:used|worked\s+with|worked\s+in|had|built|deployed|managed|learned|touched|written|coded\s+in|programmed\s+in|gained|acquired|operated|maintained)\b/i,
  /\b(?:haven't|hasn't|never)\s+(?:yet\s+)?(?:used|worked\s+with|worked\s+in|had|built|deployed|managed|learned|touched|written|coded\s+in|programmed\s+in|operated)\b/i,
  /\b(?:have|has)\s+yet\s+to\s+(?:use|work\s+with|learn|build\s+with|deploy)\b/i,
  /\b(?:not|never|no\s+longer)\s+(?:currently\s+)?(?:familiar|experienced|proficient|skilled|fluent|versed|trained|certified|comfortable|exposed|competent|qualified|working|using)\b/i,
  /\b(?:unfamiliar|inexperienced)\s+(?:with|in)\b/i,
  /\b(?:cannot|can't|unable\s+to)\s+(?:use|write|code|work\s+with|build\s+with|deploy)\b/i,
  /\b(?:0|zero)\s+years?\s+(?:of\s+)?(?:experience\s+)?(?:with|in|using)?\b/i,
  /\bneither\b/i,
  /\b(?:excluding|except(?:\s+for)?|not\s+including|no\s+hands-on|not\s+worked\s+with|not\s+used|not\s+known)\b/i,
  /\bno\s+(?=(?:[A-Za-z0-9_+#.-]+(?:\s*(?:,\s*(?:or|and|nor)\b|,|\/|\bor\b|\band\b|\bnor\b)\s*[A-Za-z0-9_+#.-]+){0,6})\s+(?:experience|background|knowledge|skills?|exposure|proficiency|expertise)\b)/i,
  /\bwithout\s+(?=(?:[A-Za-z0-9_+#.-]+(?:\s*(?:,\s*(?:or|and|nor)\b|,|\/|\bor\b|\band\b|\bnor\b)\s*[A-Za-z0-9_+#.-]+){0,6})\s+(?:experience|background|knowledge|skills?|exposure|proficiency)\b)/i,
  /^(?:not\s+known|not\s+used|not\s+familiar|no\s+experience|skills?\s+(?:i\s+)?(?:do\s+not|don't)\s+have|missing\s+skills?|gaps?|none|n\/a)\s*[:—–-]/i,
  /(?:无(?:任何)?(?:相关)?(?:使用|开发|实战|生产|工作)?经验|没有(?:使用|接触|用|学|掌握|做)过?|不(?:熟悉|会|掌握|具备|擅长|了解)|未(?:使用|接触|掌握|涉足)过?|缺乏.{0,12}(?:经验|能力)|零经验|尚未使用|暂未掌握)/,
];

// Backward negation triggers: negate a skill immediately preceding them (e.g., "Kubernetes: None", "Rust (0 years)", "Docker (no production experience yet)").
const BACKWARD_NEGATION_REGEX =
  /^\s*(?:[:—–-]\s*|\(\s*)(?:none(?:\s+yet)?|n\/a|nil|no\s+(?:(?:prior|direct|hands-on|production|commercial|work|any)\s+){0,2}experience(?:\s+yet)?|0\s+years?(?:\s+of\s+experience)?|zero\s+experience|not\s+(?:yet\s+)?used(?:\s+in\s+production)?|not\s+familiar|unfamiliar|not\s+proficient|no\s+background|never\s+used|do\s+not\s+have|don't\s+have|no\b|false\b|无经验|未掌握|不熟悉|未使用|没有)/i;

function textContainsAnyKnownSkill(text) {
  for (const skill of COMPILED_SKILLS) {
    if (skill.matchers.some((m) => m.regex.test(text))) return true;
  }
  return false;
}

// Split a resume line into semantic clauses without breaking "Node.js", "Next.js", ".NET", or emails.
function splitLineIntoClauses(line) {
  const raw = String(line || '');
  if (!raw.trim()) return [];

  // Separate parenthetical sub-clauses so "(no Kubernetes or Terraform)" stays isolated from outer skills,
  // while keeping pure status-negation tags like "(no production experience yet)" attached to preceding skills.
  const segments = [];
  let cursor = 0;
  const parenRegex = /\(([^()]+)\)/g;
  let pm;
  while ((pm = parenRegex.exec(raw)) !== null) {
    const before = raw.slice(cursor, pm.index);
    const inner = pm[1].trim();
    const isSuffixNegationTag =
      BACKWARD_NEGATION_REGEX.test(`(${inner})`) && !textContainsAnyKnownSkill(inner);
    if (isSuffixNegationTag) {
      segments.push(`${before}(${inner})`);
    } else {
      if (before.trim()) segments.push(before);
      if (inner) segments.push(inner);
    }
    cursor = pm.index + pm[0].length;
  }
  const tail = raw.slice(cursor);
  if (tail.trim()) segments.push(tail);

  const clauses = [];
  const clauseSplitRegex =
    /(?:\.(?=\s+[A-Z\u4e00-\u9fff]|\s*$)|[;!?。；！？—–]|,\s*(?=(?:but|though|although|however|yet|while|whereas|except|excluding|not|no|without|never|haven't|hasn't|don't|doesn't|didn't|cannot|can't|lacking|lack|unfamiliar|zero|neither|nor)\b)|\s+(?=(?:but|though|although|however|whereas|except(?:\s+for)?|excluding|rather\s+than|instead\s+of)\b))/i;
  const concessiveLeadSplitRegex =
    /^(?:although|though|while|whereas|even\s+though|despite)\b[^,]+,\s+(?=(?:i\s+|we\s+|my\s+|currently\s+|have\s+|built\s+|developed\s+|worked\s+|proficient\s+|experienced\s+|skilled\s+))/i;

  for (const seg of segments) {
    const parts = seg.split(clauseSplitRegex);
    for (const part of parts) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const concMatch = concessiveLeadSplitRegex.exec(cleaned);
      if (concMatch) {
        const splitAt = concMatch[0].length;
        const left = cleaned.slice(0, splitAt).replace(/,\s*$/, '').trim();
        const right = cleaned.slice(splitAt).trim();
        if (left) clauses.push(left);
        if (right) clauses.push(right);
      } else {
        clauses.push(cleaned);
      }
    }
  }
  return clauses;
}

function findForwardNegationIndex(sanitizedClause) {
  let earliest = -1;
  for (const rx of FORWARD_NEGATION_PATTERNS) {
    const m = rx.exec(sanitizedClause);
    if (m && (earliest === -1 || m.index < earliest)) {
      earliest = m.index;
    }
  }
  return earliest;
}

function isMatchNegatedInClause(clause, matchStart, matchEnd, inNegatedSection) {
  if (inNegatedSection) return true;
  const sanitized = sanitizeBenignPhrases(clause);
  const negIdx = findForwardNegationIndex(sanitized);
  if (negIdx !== -1 && negIdx <= matchStart) {
    return true;
  }
  const after = sanitized.slice(matchEnd, Math.min(sanitized.length, matchEnd + 56));
  if (BACKWARD_NEGATION_REGEX.test(after)) {
    return true;
  }
  // Handle inline suffix negation on a coordinated list: "Kubernetes and Terraform: no experience" or "Kubernetes, Docker, or Rust (no production experience yet)"
  const tailClause = sanitized.slice(matchEnd);
  if (/^(?:\s*(?:,\s*(?:or|and|nor)\b|,|\/|\band\b|\bor\b)\s*[A-Za-z0-9_+#.-]+){0,5}\s*(?:[:—–-]\s*|\(\s*)(?:none(?:\s+yet)?|n\/a|no\s+(?:(?:prior|direct|hands-on|production|work)\s+){0,2}experience(?:\s+yet)?|0\s+years?|not\s+(?:yet\s+)?used(?:\s+in\s+production)?|not\s+familiar|unfamiliar|never\s+used|无经验|未掌握)/i.test(tailClause)) {
    return true;
  }
  return false;
}

/**
 * Raw skill detector (used for JD parsing and generic text scanning).
 */
export function detectSkills(text) {
  const normalized = String(text || '').replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [];
  const rawLines = normalized.split('\n');
  const found = [];
  for (const skill of COMPILED_SKILLS) {
    let matchedAlias = null;
    for (const m of skill.matchers) {
      if (m.regex.test(normalized)) {
        matchedAlias = m.alias;
        break;
      }
    }
    if (matchedAlias) {
      const hitLines = [];
      for (let i = 0; i < rawLines.length && hitLines.length < 4; i++) {
        if (skill.matchers.some((m) => m.regex.test(rawLines[i]))) {
          hitLines.push(i + 1);
        }
      }
      found.push({
        id: skill.id,
        label: skill.label,
        category: skill.category,
        matchedAs: matchedAlias,
        lines: hitLines,
      });
    }
  }
  return found;
}

/**
 * Negation-aware resume skill evidence extractor.
 * Any skill explicitly denied in the resume receives ZERO match credit and is tracked in `deniedSkills`.
 */
export function extractResumeSkillEvidence(resumeText) {
  const normalized = String(resumeText || '').replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');

  const parsedClauses = [];
  let inNegatedSection = false;
  let inNegatedList = false;

  rawLines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      inNegatedList = false;
      return;
    }
    const headingCandidate = trimmed.replace(/^#{1,4}\s*/, '').replace(/^\*\*|\*\*$/g, '').replace(/:$/, '').trim();

    if (headingCandidate.length <= 52 && NEGATED_SECTION_HEADER_REGEX.test(headingCandidate)) {
      inNegatedSection = true;
      inNegatedList = false;
      return;
    }
    for (const pattern of Object.values(SECTION_PATTERNS)) {
      if (headingCandidate.length <= 42 && pattern.test(headingCandidate)) {
        inNegatedSection = false;
        inNegatedList = false;
        return;
      }
    }

    const isBulletItem = /^(?:[-•*▪▸]|\d+\.)\s+/.test(trimmed);
    const activeNegation = inNegatedSection || (inNegatedList && isBulletItem);
    if (inNegatedList && !isBulletItem) {
      inNegatedList = false;
    }

    // Detect multi-line negated list lead-in such as "Note: I do not have experience with the following skills:"
    if (/:$/.test(trimmed) && findForwardNegationIndex(sanitizeBenignPhrases(trimmed)) !== -1) {
      inNegatedList = true;
    }

    const clauses = splitLineIntoClauses(trimmed);
    for (const clause of clauses) {
      parsedClauses.push({
        lineNumber: idx + 1,
        clause,
        inNegatedSection: activeNegation,
      });
    }
  });

  const affirmedSkills = [];
  const deniedSkills = [];

  for (const skill of COMPILED_SKILLS) {
    const affirmedLines = [];
    const deniedLines = [];
    let affirmedAlias = null;
    let deniedAlias = null;
    let denialSnippet = '';

    for (const entry of parsedClauses) {
      for (const m of skill.matchers) {
        const execMatch = m.regex.exec(entry.clause);
        if (!execMatch) continue;

        const fullStr = execMatch[0];
        const tokenStr = execMatch[1] || m.alias;
        const innerOffset = fullStr.toLowerCase().indexOf(tokenStr.toLowerCase());
        const matchStart = execMatch.index + Math.max(0, innerOffset);
        const matchEnd = matchStart + tokenStr.length;

        const negated = isMatchNegatedInClause(entry.clause, matchStart, matchEnd, entry.inNegatedSection);
        if (negated) {
          if (!deniedLines.includes(entry.lineNumber)) deniedLines.push(entry.lineNumber);
          if (!deniedAlias) {
            deniedAlias = m.alias;
            denialSnippet = entry.clause.slice(0, 140);
          }
        } else {
          if (!affirmedLines.includes(entry.lineNumber)) affirmedLines.push(entry.lineNumber);
          if (!affirmedAlias) affirmedAlias = m.alias;
        }
        break;
      }
    }

    // Explicit denial strictly vetoes match credit so denied skills never earn points.
    if (deniedLines.length > 0) {
      deniedSkills.push({
        id: skill.id,
        label: skill.label,
        category: skill.category,
        matchedAs: deniedAlias || skill.label,
        deniedLines: deniedLines.slice(0, 4),
        evidenceSnippet: denialSnippet,
      });
    } else if (affirmedLines.length > 0) {
      affirmedSkills.push({
        id: skill.id,
        label: skill.label,
        category: skill.category,
        matchedAs: affirmedAlias || skill.label,
        lines: affirmedLines.slice(0, 4),
      });
    }
  }

  function evaluateDynamicTerm(term) {
    const regex = buildAliasRegex(term);
    const affirmedLines = [];
    const deniedLines = [];
    let denialSnippet = '';

    for (const entry of parsedClauses) {
      const execMatch = regex.exec(entry.clause);
      if (!execMatch) continue;
      const fullStr = execMatch[0];
      const tokenStr = execMatch[1] || term;
      const innerOffset = fullStr.toLowerCase().indexOf(tokenStr.toLowerCase());
      const matchStart = execMatch.index + Math.max(0, innerOffset);
      const matchEnd = matchStart + tokenStr.length;

      if (isMatchNegatedInClause(entry.clause, matchStart, matchEnd, entry.inNegatedSection)) {
        if (!deniedLines.includes(entry.lineNumber)) deniedLines.push(entry.lineNumber);
        if (!denialSnippet) denialSnippet = entry.clause.slice(0, 140);
      } else {
        if (!affirmedLines.includes(entry.lineNumber)) affirmedLines.push(entry.lineNumber);
      }
    }

    return {
      affirmed: deniedLines.length === 0 && affirmedLines.length > 0,
      denied: deniedLines.length > 0,
      affirmedLines: affirmedLines.slice(0, 4),
      deniedLines: deniedLines.slice(0, 4),
      denialSnippet,
    };
  }

  return {
    affirmedSkills,
    deniedSkills,
    evaluateDynamicTerm,
  };
}

const DYNAMIC_STOPWORDS = new Set([
  'about', 'above', 'across', 'after', 'agile', 'ability', 'anna', 'applicant', 'application',
  'apply', 'background', 'based', 'benefits', 'between', 'bonus', 'build', 'building',
  'business', 'candidate', 'career', 'closely', 'collaboration', 'collaborative', 'company',
  'competitive', 'computer', 'culture', 'customer', 'customers', 'daily', 'degree', 'deliver',
  'dental', 'department', 'design', 'develop', 'developer', 'development', 'digital', 'direct',
  'diverse', 'drive', 'driving', 'early', 'education', 'employment', 'engineer', 'engineering',
  'english', 'ensure', 'environment', 'equal', 'equity', 'every', 'excellent', 'experience',
  'experienced', 'fast', 'flexible', 'focus', 'focused', 'founder', 'founding', 'friday',
  'full', 'global', 'good', 'great', 'group', 'growing', 'growth', 'hands', 'health', 'help',
  'helping', 'high', 'highly', 'hiring', 'hybrid', 'ideal', 'impact', 'implement', 'include',
  'including', 'industry', 'information', 'innovation', 'innovative', 'insurance', 'internal',
  'interview', 'join', 'joining', 'junior', 'knowledge', 'large', 'lead', 'leader', 'leading',
  'learn', 'learning', 'level', 'life', 'location', 'looking', 'maintain', 'make', 'making',
  'manage', 'management', 'manager', 'market', 'medical', 'member', 'members', 'million',
  'minimum', 'mission', 'modern', 'monday', 'month', 'months', 'multiple', 'must', 'national',
  'need', 'needed', 'next', 'nice', 'north', 'office', 'offering', 'open', 'opportunity',
  'optional', 'organization', 'other', 'ownership', 'paid', 'parental', 'part', 'partner',
  'partners', 'passion', 'passionate', 'people', 'performance', 'person', 'personal', 'place',
  'platform', 'plus', 'policy', 'position', 'preferred', 'prefer', 'problem', 'problems',
  'process', 'product', 'production', 'products', 'professional', 'program', 'project',
  'projects', 'provide', 'proven', 'public', 'qualifications', 'qualified', 'quality', 'range',
  'rapidly', 'related', 'remote', 'report', 'reporting', 'required', 'requirements', 'research',
  'responsibilities', 'responsibility', 'results', 'role', 'salary', 'scale', 'scaling',
  'science', 'seeking', 'self', 'senior', 'service', 'services', 'share', 'shipping', 'skills',
  'small', 'software', 'solutions', 'solve', 'solving', 'space', 'staff', 'stage', 'standard',
  'standards', 'start', 'startup', 'status', 'strong', 'success', 'successful', 'support',
  'supporting', 'system', 'systems', 'take', 'team', 'teams', 'technical', 'technology',
  'their', 'through', 'time', 'title', 'today', 'together', 'tools', 'track', 'translate',
  'understanding', 'united', 'unlimited', 'user', 'users', 'using', 'value', 'values',
  'veteran', 'vision', 'well', 'what', 'where', 'while', 'with', 'within', 'without', 'work',
  'working', 'world', 'write', 'writing', 'year', 'years', 'your',
]);

export function extractDynamicKeywords(jdText, existingSkillLabels = [], limit = 10) {
  const raw = String(jdText || '');
  if (!raw.trim()) return [];
  const knownLower = new Set(existingSkillLabels.map((s) => s.toLowerCase()));
  const counts = new Map();

  // Match capitalized tech/product terms or hyphenated domain terms (e.g., FinTech, WebRTC, HIPAA, B2B SaaS, Multi-Modal)
  const matches = raw.match(/\b(?:[A-Z][A-Za-z0-9+#.-]{2,20}|[a-z]{3,16}-[a-z]{3,16})\b/g) || [];
  for (const token of matches) {
    const clean = token.replace(/[.,;:]+$/, '');
    const lower = clean.toLowerCase();
    if (clean.length < 3 || clean.length > 24) continue;
    if (DYNAMIC_STOPWORDS.has(lower) || knownLower.has(lower)) continue;
    if (/^\d+$/.test(clean)) continue;
    const entry = counts.get(lower) || { term: clean, count: 0 };
    entry.count += 1;
    counts.set(lower, entry);
  }

  return [...counts.values()]
    .filter((item) => item.count >= 2 || /[A-Z].*[A-Z0-9+#]/.test(item.term))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
    .slice(0, limit)
    .map((item) => item.term);
}

export function parseJobPosting(jdText, overrides = {}) {
  const text = String(jdText || '').replace(/\r\n/g, '\n').trim();
  const rawLines = text.split('\n');
  const lines = rawLines.map((l) => l.trim()).filter(Boolean);

  let inferredTitle = overrides.roleTitle || '';
  let inferredCompany = overrides.company || '';

  if (!inferredTitle && lines.length > 0) {
    const first = lines[0].replace(/^#+\s*/, '').replace(/^\*\*|\*\*$/g, '');
    if (first.includes(' at ')) {
      const [t, c] = first.split(/\s+at\s+/i);
      inferredTitle = t.trim();
      inferredCompany = inferredCompany || c.split(/[|—–-]/)[0].trim();
    } else if (first.includes(' — ') || first.includes(' - ')) {
      const parts = first.split(/\s+[—–-]\s+/);
      inferredTitle = parts[0].trim();
      if (!inferredCompany && parts[1] && parts[1].length < 40) {
        inferredCompany = parts[1].trim();
      }
    } else if (first.length <= 80) {
      inferredTitle = first;
    }
  }

  if (!inferredCompany) {
    const companyMatch = text.match(/(?:Company|Organization|About)\s*:\s*([A-Z][A-Za-z0-9 .&-]{1,40})/);
    if (companyMatch) inferredCompany = companyMatch[1].trim();
  }

  // Extract required years of experience
  let requiredYears = null;
  const yearsMatches = [...text.matchAll(/(\d{1,2})\s*\+?\s*(?:-\s*\d{1,2}\s*)?years?\s+(?:of\s+)?(?:professional\s+|relevant\s+|industry\s+)?experience/gi)];
  if (yearsMatches.length > 0) {
    const positiveYears = yearsMatches.map((m) => Number(m[1])).filter((n) => n > 0 && n <= 25);
    if (positiveYears.length > 0) requiredYears = Math.min(...positiveYears);
  }

  // Extract compensation hint
  const compMatch = text.match(/\$\s?\d{2,3}(?:,\d{3}|[kK])(?:\s*[-–—to]+\s*\$\s?\d{2,3}(?:,\d{3}|[kK]))?/);
  const compensation = compMatch ? compMatch[0].trim() : null;

  // Extract work mode
  let workMode = 'Unspecified';
  if (/\bremote\b/i.test(text) && /\bhybrid\b/i.test(text)) workMode = 'Remote / Hybrid';
  else if (/\bremote\b/i.test(text)) workMode = 'Remote';
  else if (/\bhybrid\b/i.test(text)) workMode = 'Hybrid';
  else if (/\bon-?site\b|\bin-office\b/i.test(text)) workMode = 'On-site';

  // Segment lines into Must-Have vs Nice-to-Have buckets while preserving 1-indexed JD line positions
  let bucket = 'must';
  const mustLines = [];
  const preferredLines = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) {
      mustLines.push('');
      preferredLines.push('');
      continue;
    }
    const cleanHeader = line
      .replace(/^#+\s*/, '')
      .replace(/^\*\*|\*\*$/g, '')
      .replace(/:$/, '')
      .trim();
    if (/^(nice\s+to\s+have|preferred(\s+qualifications)?|bonus(\s+points)?|pluses|desired|what\s+sets\s+you\s+apart)/i.test(cleanHeader)) {
      bucket = 'preferred';
      mustLines.push('');
      preferredLines.push('');
      continue;
    }
    if (/^(requirements|required(\s+qualifications)?|must\s+have|what\s+you('ll)?\s+bring|what\s+we\s+look\s+for|minimum\s+qualifications|responsibilities|what\s+you('ll)?\s+do|about\s+the\s+role)/i.test(cleanHeader)) {
      bucket = 'must';
      mustLines.push('');
      preferredLines.push('');
      continue;
    }
    if (/nice\s+to\s+have|preferred|bonus\s+if|plus\s+if/i.test(line)) {
      mustLines.push('');
      preferredLines.push(line);
    } else if (bucket === 'preferred') {
      mustLines.push('');
      preferredLines.push(line);
    } else {
      mustLines.push(line);
      preferredLines.push('');
    }
  }

  const mustSkills = detectSkills(mustLines.join('\n')).map((s) => ({
    ...s,
    jdLines: s.lines,
  }));
  const mustIds = new Set(mustSkills.map((s) => s.id));
  const preferredSkills = detectSkills(preferredLines.join('\n'))
    .filter((s) => !mustIds.has(s.id))
    .map((s) => ({
      ...s,
      jdLines: s.lines,
    }));

  const allLabels = [...mustSkills, ...preferredSkills].map((s) => s.label);
  const dynamicTerms = extractDynamicKeywords(text, allLabels, 8);

  return {
    roleTitle: inferredTitle || 'Target Role',
    company: inferredCompany || 'Target Company',
    workMode,
    requiredYears,
    compensation,
    mustHaveSkills: mustSkills,
    preferredSkills,
    dynamicTerms,
    totalRequirementsCount: mustSkills.length + preferredSkills.length,
  };
}

export function parseResume(resumeText) {
  const raw = String(resumeText || '').replace(/\r\n/g, '\n');
  const lines = raw.split('\n');

  const hasEmail = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(raw);
  const hasPhone = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.test(raw);
  const hasLinks = /(?:linkedin\.com|github\.com|https?:\/\/|[a-z0-9-]+\.(?:dev|io|me|com)\/)/i.test(raw);

  const detectedSections = new Set();
  let currentSection = 'header';
  let inNegatedSection = false;
  const bullets = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    const headingCandidate = trimmed.replace(/^#{1,4}\s*/, '').replace(/^\*\*|\*\*$/g, '').replace(/:$/, '').trim();
    if (headingCandidate.length <= 52 && NEGATED_SECTION_HEADER_REGEX.test(headingCandidate)) {
      inNegatedSection = true;
      currentSection = 'gaps';
      return;
    }
    for (const [secKey, pattern] of Object.entries(SECTION_PATTERNS)) {
      if (headingCandidate.length <= 42 && pattern.test(headingCandidate)) {
        detectedSections.add(secKey);
        currentSection = secKey;
        inNegatedSection = false;
        return;
      }
    }

    const bulletMatch = trimmed.match(/^(?:[-•*▪▸]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const content = bulletMatch[1].trim();
      // Skip tiny skill-only list items under skills/gaps sections
      if (currentSection !== 'skills' && !inNegatedSection && content.split(/\s+/).length >= 5) {
        bullets.push({
          index: bullets.length,
          lineNumber: idx + 1,
          section: currentSection,
          text: content,
        });
      }
    }
  });

  // Estimate years of experience (ignore "0 years" denials of individual skills)
  let estimatedYears = null;
  const explicitYearsMatches = [...raw.matchAll(/\b([1-9]\d?)\+?\s+years?\s+(?:of\s+)?(?:professional\s+|relevant\s+|industry\s+|software\s+|engineering\s+|product\s+)?experience\b/gi)];
  if (explicitYearsMatches.length > 0) {
    estimatedYears = Number(explicitYearsMatches[0][1]);
  } else {
    const currentYear = new Date().getFullYear();
    const yearMatches = [...raw.matchAll(/\b(20\d{2})\s*[-–—to]+\s*(20\d{2}|present|current|now)\b/gi)];
    if (yearMatches.length > 0) {
      const starts = yearMatches.map((m) => Number(m[1]));
      const ends = yearMatches.map((m) => (/present|current|now/i.test(m[2]) ? currentYear : Number(m[2])));
      const span = Math.max(...ends) - Math.min(...starts);
      if (span >= 0 && span <= 35) estimatedYears = Math.max(1, span);
    }
  }

  const evidence = extractResumeSkillEvidence(raw);
  const candidateName = lines.find((l) => l.trim())?.replace(/^#+\s*/, '').split(/[|—–-]/)[0]?.trim() || 'Candidate';

  return {
    candidateName,
    contact: { hasEmail, hasPhone, hasLinks },
    sections: [...detectedSections],
    bullets,
    estimatedYears,
    skills: evidence.affirmedSkills,
    deniedSkills: evidence.deniedSkills,
    evaluateDynamicTerm: evidence.evaluateDynamicTerm,
    wordCount: raw.trim() ? raw.trim().split(/\s+/).length : 0,
  };
}

const METRIC_REGEX = /(?:\b\d+(?:\.\d+)?\s*(?:%|x|ms|s|sec|seconds|mins?|hours?|days?|weeks?|k|m|b|tb|gb|mb|rps|qps|users|customers|clients|engineers|repos|endpoints|markets|pipelines)\b|\$\s*\d+(?:\.\d+)?\s*[kmb]?|\b(?:reduced|increased|grew|lifted|cut|saved|improved|accelerated)\b[^.]{0,40}\b\d+)/i;

export function auditBullets(input, targetSkillLabels = [], deniedSkillLabels = []) {
  const bullets = Array.isArray(input)
    ? input.map((b, idx) => (typeof b === 'string' ? { index: idx, lineNumber: idx + 1, text: b } : b))
    : parseResume(input).bullets;

  const deniedLowerSet = new Set(deniedSkillLabels.map((s) => String(s).toLowerCase()));
  const allowedTargets = targetSkillLabels.filter((s) => !deniedLowerSet.has(String(s).toLowerCase()));
  const seenOpeners = new Map();

  return bullets.map((bullet) => {
    const text = String(bullet.text || '').trim();
    const words = text.split(/\s+/).filter(Boolean);
    const wordCount = words.length;
    const firstWordRaw = (words[0] || '').toLowerCase().replace(/[^a-z-]/g, '');

    let score = 50;
    const issues = [];
    const strengths = [];

    // 1. Action Verb Check (X / Z)
    const hasWeakOpener = WEAK_OPENERS.some((rx) => rx.test(text));
    const hasStrongVerb = STRONG_ACTION_VERBS.has(firstWordRaw);

    if (hasWeakOpener) {
      score -= 20;
      issues.push('Starts with passive/weak phrasing (e.g., "Responsible for" / "Worked on") instead of an ownership verb.');
    } else if (hasStrongVerb) {
      score += 18;
      strengths.push(`Strong ownership verb ("${words[0]}")`);
    } else {
      issues.push('Consider leading with a sharper past-tense impact verb (e.g., Developed, Shipped, Reduced, Improved).');
    }

    // Track verb repetition
    if (firstWordRaw) {
      const priorCount = seenOpeners.get(firstWordRaw) || 0;
      seenOpeners.set(firstWordRaw, priorCount + 1);
      if (priorCount >= 1) {
        score -= 6;
        issues.push(`Repeated opening verb "${words[0]}" — vary lead verbs across bullets.`);
      }
    }

    // 2. Quantification / Measurable Result (Y in XYZ)
    const hasMetric = METRIC_REGEX.test(text);
    if (hasMetric) {
      score += 24;
      strengths.push('Contains measurable outcome / scale metric');
    } else {
      score -= 14;
      issues.push('No concrete metric detected — add scope, latency, %, revenue, or volume (XYZ formula).');
    }

    // 3. Length & Skimmability (12 - 32 words optimal for 1-2 line ATS bullets)
    if (wordCount < 10) {
      score -= 12;
      issues.push(`Too brief (${wordCount} words) — lacks technical/business mechanism ("by doing Z").`);
    } else if (wordCount > 38) {
      score -= 10;
      issues.push(`Run-on bullet (${wordCount} words) — split or tighten to <= 32 words for 6-second recruiter scan.`);
    } else {
      score += 8;
      strengths.push(`Optimal scan length (${wordCount} words)`);
    }

    // 4. Buzzwords / Clichés
    const lowerText = text.toLowerCase();
    const hitCliches = BUZZWORD_CLICHES.filter((c) => lowerText.includes(c));
    if (hitCliches.length > 0) {
      score -= 12;
      issues.push(`Contains vague cliché (${hitCliches.join(', ')}) — replace with concrete evidence.`);
    }

    // 5. JD Keyword Anchoring (negation-aware so denied terms inside a bullet earn zero bonus)
    const bulletEvidence = extractResumeSkillEvidence(text);
    const matchedTargets = allowedTargets.filter((kw) => bulletEvidence.evaluateDynamicTerm(kw).affirmed);
    if (matchedTargets.length > 0) {
      score += Math.min(10, matchedTargets.length * 5);
      strengths.push(`Aligns with JD terms (${matchedTargets.slice(0, 3).join(', ')})`);
    }

    const clampedScore = Math.max(10, Math.min(100, Math.round(score)));
    const tier = clampedScore >= 82 ? 'strong' : clampedScore >= 60 ? 'moderate' : 'needs_work';

    return {
      index: bullet.index,
      lineNumber: bullet.lineNumber,
      section: bullet.section || 'experience',
      text,
      wordCount,
      score: clampedScore,
      tier,
      hasMetric,
      hasStrongVerb,
      hasWeakOpener,
      matchedTargets,
      issues,
      strengths,
    };
  });
}

export function analyzeMatch({ resumeText, jdText, roleTitle, company }) {
  const jd = parseJobPosting(jdText, { roleTitle, company });
  const resume = parseResume(resumeText);

  const resumeSkillMap = new Map(resume.skills.map((s) => [s.id, s]));
  const resumeSkillIds = new Set(resume.skills.map((s) => s.id));
  const deniedSkillMap = new Map(resume.deniedSkills.map((s) => [s.id, s]));

  const enrichMatched = (s) => {
    const rSkill = resumeSkillMap.get(s.id);
    return {
      ...s,
      jdLines: s.jdLines || s.lines || [],
      resumeLines: rSkill?.lines || [],
      resumeMatchedAs: rSkill?.matchedAs || s.label,
    };
  };

  const enrichMissing = (s) => {
    const denied = deniedSkillMap.get(s.id);
    return {
      ...s,
      jdLines: s.jdLines || s.lines || [],
      explicitlyDenied: Boolean(denied),
      deniedLines: denied?.deniedLines || [],
      denialSnippet: denied?.evidenceSnippet || '',
    };
  };

  // Explicitly denied skills are excluded from resumeSkillIds -> guaranteed 0 match credit!
  const matchedMustHave = jd.mustHaveSkills
    .filter((s) => resumeSkillIds.has(s.id) && !deniedSkillMap.has(s.id))
    .map(enrichMatched);
  const missingMustHave = jd.mustHaveSkills
    .filter((s) => !resumeSkillIds.has(s.id) || deniedSkillMap.has(s.id))
    .map(enrichMissing);

  const matchedPreferred = jd.preferredSkills
    .filter((s) => resumeSkillIds.has(s.id) && !deniedSkillMap.has(s.id))
    .map(enrichMatched);
  const missingPreferred = jd.preferredSkills
    .filter((s) => !resumeSkillIds.has(s.id) || deniedSkillMap.has(s.id))
    .map(enrichMissing);

  // Negation-aware dynamic JD keyword matching (never awards credit to denied terms)
  const matchedDynamic = [];
  const missingDynamic = [];
  const deniedDynamic = [];
  for (const term of jd.dynamicTerms) {
    const res = resume.evaluateDynamicTerm(term);
    if (res.affirmed) {
      matchedDynamic.push(term);
    } else {
      missingDynamic.push(term);
      if (res.denied) {
        deniedDynamic.push({
          id: `dynamic-${term.toLowerCase()}`,
          label: term,
          tier: 'dynamic',
          deniedLines: res.deniedLines,
          evidenceSnippet: res.denialSnippet,
        });
      }
    }
  }

  // Collect all JD-relevant explicitly denied skills (plus any other explicitly denied skills in resume)
  const deniedSkills = [
    ...missingMustHave
      .filter((s) => s.explicitlyDenied)
      .map((s) => ({
        id: s.id,
        label: s.label,
        tier: 'must_have',
        jdLines: s.jdLines,
        deniedLines: s.deniedLines,
        evidenceSnippet: s.denialSnippet,
      })),
    ...missingPreferred
      .filter((s) => s.explicitlyDenied)
      .map((s) => ({
        id: s.id,
        label: s.label,
        tier: 'preferred',
        jdLines: s.jdLines,
        deniedLines: s.deniedLines,
        evidenceSnippet: s.denialSnippet,
      })),
    ...deniedDynamic,
  ];
  const seenDeniedIds = new Set(deniedSkills.map((s) => s.id));
  for (const ds of resume.deniedSkills) {
    if (!seenDeniedIds.has(ds.id)) {
      deniedSkills.push({
        id: ds.id,
        label: ds.label,
        tier: 'resume_only',
        jdLines: [],
        deniedLines: ds.deniedLines,
        evidenceSnippet: ds.evidenceSnippet,
      });
    }
  }

  const allJdLabels = [
    ...jd.mustHaveSkills.map((s) => s.label),
    ...jd.preferredSkills.map((s) => s.label),
    ...jd.dynamicTerms,
  ];
  const deniedLabels = deniedSkills.map((s) => s.label);
  const bulletAudits = auditBullets(resume.bullets, allJdLabels, deniedLabels);

  // Sub-score 1: Hard Skills & Domain Coverage (0-100, weight 45%)
  const totalWeightedSkills =
    jd.mustHaveSkills.length * 2.2 +
    jd.preferredSkills.length * 1.0 +
    jd.dynamicTerms.length * 0.6;

  const earnedWeightedSkills =
    matchedMustHave.length * 2.2 +
    matchedPreferred.length * 1.0 +
    matchedDynamic.length * 0.6;

  const hardSkillsScore = totalWeightedSkills > 0
    ? Math.round((earnedWeightedSkills / totalWeightedSkills) * 100)
    : resume.skills.length > 0 ? 78 : 40;

  // Sub-score 2: Must-Have Requirement Coverage (0-100, weight 25%)
  const mustHaveScore = jd.mustHaveSkills.length > 0
    ? Math.round((matchedMustHave.length / jd.mustHaveSkills.length) * 100)
    : hardSkillsScore;

  // Sub-score 3: XYZ Impact & Bullet Quality (0-100, weight 20%)
  const impactScore = bulletAudits.length > 0
    ? Math.round(bulletAudits.reduce((acc, b) => acc + b.score, 0) / bulletAudits.length)
    : 35;

  // Sub-score 4: ATS Structure & Seniority Readiness (0-100, weight 10%)
  let atsReadiness = 0;
  if (resume.contact.hasEmail) atsReadiness += 20;
  if (resume.contact.hasLinks) atsReadiness += 15;
  if (resume.sections.includes('experience')) atsReadiness += 25;
  if (resume.sections.includes('skills')) atsReadiness += 15;
  if (resume.sections.includes('education') || resume.sections.includes('projects')) atsReadiness += 15;

  let seniorityStatus = 'aligned';
  if (jd.requiredYears && resume.estimatedYears !== null) {
    if (resume.estimatedYears >= jd.requiredYears) {
      atsReadiness += 10;
      seniorityStatus = 'meets_or_exceeds';
    } else if (jd.requiredYears - resume.estimatedYears <= 1) {
      atsReadiness += 7;
      seniorityStatus = 'close_stretch';
    } else {
      atsReadiness += 3;
      seniorityStatus = 'gap';
    }
  } else {
    atsReadiness += 8;
  }
  atsReadiness = Math.min(100, atsReadiness);

  const matchScore = Math.max(
    5,
    Math.min(
      100,
      Math.round(
        hardSkillsScore * 0.45 +
        mustHaveScore * 0.25 +
        impactScore * 0.20 +
        atsReadiness * 0.10,
      ),
    ),
  );

  const grade =
    matchScore >= 82
      ? 'Strong Fit'
      : matchScore >= 66
        ? 'Competitive'
        : matchScore >= 48
          ? 'Partial Fit'
          : 'Needs Tailoring';

  // Actionable top priorities (never recommend claiming explicitly denied skills!)
  const topPriorities = [];
  const deniedJdSkills = deniedSkills.filter((s) => s.tier === 'must_have' || s.tier === 'preferred' || s.tier === 'dynamic');
  if (deniedJdSkills.length > 0) {
    topPriorities.push({
      severity: 'high',
      title: `${deniedJdSkills.length} required/preferred skill${deniedJdSkills.length > 1 ? 's' : ''} explicitly denied in resume (0 match credit)`,
      detail: `Your resume states you do not have ${deniedJdSkills.slice(0, 4).map((s) => s.label).join(', ')}. RoleFit gives 0 credit and will never fabricate them; plan how to address these genuine gaps honestly in interviews.`,
    });
  }
  const unmentionedMissingMust = missingMustHave.filter((s) => !s.explicitlyDenied);
  if (unmentionedMissingMust.length > 0) {
    topPriorities.push({
      severity: 'high',
      title: `Review ${unmentionedMissingMust.length} unmentioned must-have skill${unmentionedMissingMust.length > 1 ? 's' : ''}`,
      detail: `Only if you genuinely have hands-on experience with ${unmentionedMissingMust.slice(0, 4).map((s) => s.label).join(', ')}, highlight that existing experience clearly in your resume.`,
    });
  }
  const unquantifiedCount = bulletAudits.filter((b) => !b.hasMetric).length;
  if (unquantifiedCount > 0) {
    topPriorities.push({
      severity: unquantifiedCount >= 3 ? 'high' : 'medium',
      title: `Quantify ${unquantifiedCount} experience bullet${unquantifiedCount > 1 ? 's' : ''} using XYZ format`,
      detail: 'Add your real scope, latency, conversion, revenue, or volume figures where available without inventing metrics.',
    });
  }
  const weakOpenerCount = bulletAudits.filter((b) => b.hasWeakOpener).length;
  if (weakOpenerCount > 0) {
    topPriorities.push({
      severity: 'medium',
      title: `Replace ${weakOpenerCount} passive bullet opener${weakOpenerCount > 1 ? 's' : ''}`,
      detail: 'Tighten passive openers ("Responsible for / Worked on / Helped with") using accurate verbs that preserve your true role and scope.',
    });
  }
  if (!resume.sections.includes('skills')) {
    topPriorities.push({
      severity: 'medium',
      title: 'Add a dedicated ATS "Skills" section',
      detail: 'Standard section headers ("Experience", "Skills", "Education") improve Workday/Greenhouse/Lever parser recall.',
    });
  }
  const unmentionedMissingPref = missingPreferred.filter((s) => !s.explicitlyDenied);
  if (unmentionedMissingPref.length > 0) {
    topPriorities.push({
      severity: 'low',
      title: `Bonus differentiators unmentioned (${unmentionedMissingPref.slice(0, 3).map((s) => s.label).join(', ')})`,
      detail: 'Only mention bonus tools if you have genuine hands-on experience with them.',
    });
  }

  return {
    matchScore,
    grade,
    breakdown: {
      hardSkills: hardSkillsScore,
      mustHaveAlignment: mustHaveScore,
      impactQuantification: impactScore,
      atsReadiness,
    },
    job: jd,
    resume: {
      candidateName: resume.candidateName,
      wordCount: resume.wordCount,
      estimatedYears: resume.estimatedYears,
      sections: resume.sections,
      contact: resume.contact,
      detectedSkillsCount: resume.skills.length,
      deniedSkillsCount: resume.deniedSkills.length,
    },
    seniority: {
      status: seniorityStatus,
      requiredYears: jd.requiredYears,
      candidateYears: resume.estimatedYears,
    },
    keywords: {
      matchedMustHave,
      missingMustHave,
      matchedPreferred,
      missingPreferred,
      matchedDynamic,
      missingDynamic,
      deniedSkills,
    },
    bulletAudits,
    weakestBullets: [...bulletAudits].sort((a, b) => a.score - b.score).slice(0, 5),
    topPriorities,
    methodology: {
      engineVersion: '1.0.7',
      taxonomySkillsCount: SKILL_CATALOG.length,
      weights: {
        hardSkills: 45,
        mustHaveAlignment: 25,
        impactQuantification: 20,
        atsReadiness: 10,
      },
      standards: [
        'Negation-aware skill matching: explicitly denied skills in the resume receive strictly 0 match credit.',
        'Strict fact-preservation rewrite guard: bullet rewrites never inject unverified skills, numbers, or fabricated work experience.',
        'Google XYZ Resume Formula (Laszlo Bock, Work Rules!): Accomplished [X] as measured by [Y], by doing [Z].',
        `Open deterministic skill taxonomy (${SKILL_CATALOG.length} canonical skills + boundary-safe alias regexes in src/core/taxonomy.js).`,
      ],
    },
  };
}

// ============================================================================
// FACT-PRESERVING REWRITE GENERATOR & DETERMINISTIC VERIFICATION GUARD
// ============================================================================

const GERUND_TO_PAST = {
  building: 'Built',
  developing: 'Developed',
  maintaining: 'Maintained',
  managing: 'Managed',
  supporting: 'Supported',
  testing: 'Tested',
  designing: 'Designed',
  implementing: 'Implemented',
  writing: 'Wrote',
  creating: 'Created',
  updating: 'Updated',
  monitoring: 'Monitored',
  coordinating: 'Coordinated',
  analyzing: 'Analyzed',
  documenting: 'Documented',
  troubleshooting: 'Troubleshot',
  debugging: 'Debugged',
  reviewing: 'Reviewed',
  deploying: 'Deployed',
  operating: 'Operated',
  improving: 'Improved',
  optimizing: 'Optimized',
  running: 'Ran',
  handling: 'Handled',
  organizing: 'Organized',
  preparing: 'Prepared',
  tracking: 'Tracked',
  configuring: 'Configured',
  integrating: 'Integrated',
  automating: 'Automated',
  migrating: 'Migrated',
  refactoring: 'Refactored',
};

const BASE_TO_PAST = {
  build: 'Built',
  develop: 'Developed',
  maintain: 'Maintained',
  manage: 'Managed',
  support: 'Supported',
  test: 'Tested',
  design: 'Designed',
  implement: 'Implemented',
  write: 'Wrote',
  create: 'Created',
  update: 'Updated',
  monitor: 'Monitored',
  coordinate: 'Coordinated',
  analyze: 'Analyzed',
  document: 'Documented',
  debug: 'Debugged',
  review: 'Reviewed',
  deploy: 'Deployed',
  improve: 'Improved',
  optimize: 'Optimized',
  run: 'Ran',
  handle: 'Handled',
  organize: 'Organized',
  prepare: 'Prepared',
  track: 'Tracked',
};

/**
 * Generates a strictly fact-preserving deterministic bullet upgrade:
 *  - Tightens passive openers without overstating scope or seniority
 *  - Removes vague clichés
 *  - NEVER adds missing JD skills, new tools, numbers, teams, or unverified outcomes
 */
export function buildFactPreservingRewrite(bullet) {
  const original = String(typeof bullet === 'string' ? bullet : bullet?.text || '').trim();
  if (!original) return original;

  let text = original.replace(/\s+/g, ' ').trim();
  const hasTrailingPeriod = /\.$/.test(text);
  text = text.replace(/\.$/, '');

  // Strip filler clichés while preserving all concrete nouns/actions
  for (const cliche of BUZZWORD_CLICHES) {
    const rx = new RegExp(`\\b${escapeRegex(cliche)}\\b[,;]?\\s*`, 'gi');
    text = text.replace(rx, '');
  }
  text = text.replace(/\s+/g, ' ').trim();

  // Truthful weak-opener tightening (never upgrades "helped/assisted" into solo leadership!)
  const respGerund = text.match(/^(?:was\s+)?responsible\s+for\s+([a-z]+ing)\b\s*(.*)$/i);
  const helpedTo = text.match(/^(?:helped|assisted)\s+(?:to\s+)([a-z]+)\b\s*(.*)$/i);
  const helpedWith = text.match(/^(?:helped|assisted)\s+(?:with|in)\s+(.+)$/i);
  const workedOn = text.match(/^worked\s+on\s+(.+)$/i);
  const participated = text.match(/^participated\s+in\s+(.+)$/i);
  const respNoun = text.match(/^(?:was\s+)?responsible\s+for\s+(.+)$/i);
  const duties = text.match(/^duties\s+included\s+(.+)$/i);

  if (respGerund) {
    const past = GERUND_TO_PAST[respGerund[1].toLowerCase()];
    text = past ? `${past} ${respGerund[2]}`.trim() : `Handled ${respGerund[1].toLowerCase()} ${respGerund[2]}`.trim();
  } else if (helpedTo) {
    text = `Supported efforts to ${helpedTo[1].toLowerCase()} ${helpedTo[2]}`.trim();
  } else if (helpedWith) {
    text = `Supported ${helpedWith[1]}`.trim();
  } else if (workedOn) {
    const rest = workedOn[1].trim();
    const isTechnicalWork = /\b(api|apis|pipeline|pipelines|backend|frontend|service|services|app|apps|code|feature|features|tool|tools|script|scripts|database|system|systems|ui|component|components|module|modules|website|platform)\b/i.test(rest);
    text = `${isTechnicalWork ? 'Developed' : 'Supported'} ${rest}`;
  } else if (participated) {
    text = `Collaborated on ${participated[1].trim()}`;
  } else if (respNoun) {
    text = `Managed ${respNoun[1].trim()}`;
  } else if (duties) {
    const rest = duties[1].trim();
    const mGer = rest.match(/^([a-z]+ing)\b\s*(.*)$/i);
    if (mGer && GERUND_TO_PAST[mGer[1].toLowerCase()]) {
      text = `${GERUND_TO_PAST[mGer[1].toLowerCase()]} ${mGer[2]}`.trim();
    } else {
      text = `Handled ${rest}`;
    }
  } else {
    // Check base verb after "Tasked with ..."
    const tasked = text.match(/^tasked\s+with\s+([a-z]+ing)\b\s*(.*)$/i);
    if (tasked && GERUND_TO_PAST[tasked[1].toLowerCase()]) {
      text = `${GERUND_TO_PAST[tasked[1].toLowerCase()]} ${tasked[2]}`.trim();
    }
  }

  // Capitalize first letter cleanly
  if (text.length > 0) {
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }

  const hasMetric = METRIC_REGEX.test(original);
  if (!hasMetric && !/\[[^\]]+\]/.test(text)) {
    text = `${text} ([add verified metric/scope])`;
  }

  return hasTrailingPeriod || /\.$/.test(original) ? `${text.replace(/\.$/, '')}.` : text;
}

const FABRICATED_EXPERIENCE_PHRASES = [
  'led a team',
  'managed a team',
  'direct reports',
  'mentored',
  'coached',
  'cross-functional',
  'stakeholders',
  'c-suite',
  'board of directors',
  'enterprise clients',
  'enterprise customers',
  'fortune 500',
  'production reliability',
  'delivery velocity',
  'manual turnaround',
  'monthly workflows',
  'weekly workflows',
  'from scratch',
  'end-to-end',
  'company-wide',
  'org-wide',
  'mission-critical',
  'high-availability',
  'microservices',
  'ci/cd',
  'automated testing',
  'unit tests',
  'integration tests',
  'cloud infrastructure',
  'revenue',
  'conversion rate',
  'customer retention',
  'cost savings',
  'saved $',
  'uptime',
  'sla',
  'p95',
  'p99',
  'latency',
  'throughput',
  'million',
  'billion',
];

const REWRITE_STOPWORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'over', 'per',
  'that', 'the', 'their', 'this', 'through', 'to', 'using', 'via', 'with', 'within', 'across', 'so',
  'could', 'can', 'was', 'were', 'is', 'are', 'be', 'been', 'being', 'have', 'has', 'had', 'its',
  // Truthful neutral rewrite verbs permitted when tightening weak openers
  'developed', 'built', 'maintained', 'supported', 'contributed', 'collaborated', 'handled', 'managed',
  'created', 'updated', 'monitored', 'coordinated', 'analyzed', 'documented', 'reviewed', 'improved',
  'refined', 'executed', 'delivered', 'implemented', 'organized', 'prepared', 'tracked', 'assisted',
  'operated', 'resolved', 'tested', 'configured', 'worked', 'helped', 'responsible', 'participated',
  'streamlined', 'consolidated', 'enhanced', 'strengthened', 'verified', 'troubleshot', 'debugged',
  'deployed', 'designed', 'wrote', 'ran', 'integrated', 'automated', 'migrated', 'refactored',
  'efforts', 'add', 'metric', 'scope', 'impact', 'outcome',
]);

const SOLO_LEADERSHIP_OPENERS = /^(?:architected|spearheaded|pioneered|founded|directed|headed|orchestrated|led|owned|scaled)\b/i;
const COLLABORATIVE_OPENERS = /^(?:helped|assisted|participated\s+in|contributed\s+to|supported)\b/i;

function stemToken(word) {
  const clean = String(word || '').toLowerCase().replace(/[^a-z0-9+#-]/g, '');
  if (clean.length <= 4) return clean;
  return clean.replace(/(?:ings?|ied|ies|ed|es|s|ly|ment|tion|ation)$/, '').slice(0, 6);
}

function extractNumericTokens(text) {
  return [...String(text || '').matchAll(/\b\d+(?:[.,]\d+)?(?:\s*(?:%|x|k|m|b|ms|s|hrs?|hours?|days?|weeks?|months?|years?))?\b|\$\s*\d+(?:[.,]\d+)?[kmb]?/gi)]
    .map((m) => m[0].replace(/\s+/g, '').toLowerCase());
}

/**
 * Deterministic fact-preservation guardrail for suggested bullet rewrites.
 * Rejects any rewrite that introduces unverified skills, denied skills, fabricated numbers,
 * overstated solo leadership, or work experience phrases absent from the source resume.
 */
export function verifyFactPreservingRewrite({ originalBullet, rewrittenBullet, resumeText, jdText = '' }) {
  const orig = String(originalBullet || '').trim();
  const rewritten = String(rewrittenBullet || '').trim();
  const sourceResume = String(resumeText || '');

  if (!rewritten) {
    return { valid: false, violations: ['Rewritten bullet is empty.'] };
  }

  const violations = [];
  // Strip bracketed user-fill placeholders like "[X%]" or "([add verified metric])" before factual checks
  const factualRewritten = rewritten.replace(/\(?\s*\[[^\]]+\]\s*\)?/g, ' ').replace(/\s+/g, ' ').trim();
  const factualLower = factualRewritten.toLowerCase();
  const origLower = orig.toLowerCase();
  const resumeLower = sourceResume.toLowerCase();

  // 1. Check canonical skills: a single-bullet rewrite may ONLY contain skills affirmatively present in that EXACT original bullet
  const resumeEvidence = extractResumeSkillEvidence(sourceResume);
  const origEvidence = extractResumeSkillEvidence(orig);
  const origSkillIds = new Set(origEvidence.affirmedSkills.map((s) => s.id));
  const deniedSkillIds = new Set(resumeEvidence.deniedSkills.map((s) => s.id));
  const rewrittenSkills = detectSkills(factualRewritten);

  for (const sk of rewrittenSkills) {
    if (deniedSkillIds.has(sk.id)) {
      violations.push(`Rewritten bullet introduces explicitly denied skill "${sk.label}".`);
    } else if (!origSkillIds.has(sk.id)) {
      violations.push(`Rewritten bullet introduces skill "${sk.label}" absent from the original bullet.`);
    }
  }

  // 2. Check JD dynamic keywords not affirmatively present in the original bullet
  if (jdText) {
    const jdDynamic = extractDynamicKeywords(jdText, [], 15);
    for (const term of jdDynamic) {
      const rx = buildAliasRegex(term);
      if (rx.test(factualRewritten) && !origEvidence.evaluateDynamicTerm(term).affirmed) {
        violations.push(`Rewritten bullet injects unverified JD term "${term}" absent from the original bullet.`);
      }
    }
  }

  // 3. Check numeric / metric fabrication (any concrete number outside [...] must appear in the exact original bullet)
  const origNumbers = new Set(extractNumericTokens(orig));
  const rewrittenNumbers = extractNumericTokens(factualRewritten);
  for (const num of rewrittenNumbers) {
    const bareDigits = num.replace(/[^0-9.]/g, '');
    const exists =
      origNumbers.has(num) ||
      (bareDigits && [...origNumbers].some((n) => n.replace(/[^0-9.]/g, '') === bareDigits));
    if (!exists) {
      violations.push(`Rewritten bullet introduces unverified number/metric "${num}".`);
    }
  }

  // 4. Prevent overstating collaborative/support roles as sole leadership
  if (COLLABORATIVE_OPENERS.test(orig) && SOLO_LEADERSHIP_OPENERS.test(factualRewritten)) {
    violations.push('Rewritten bullet overstates a collaborative/support role as sole leadership.');
  }

  // 5. Block common fabricated work-experience / outcome phrases not supported by original bullet or resume
  for (const phrase of FABRICATED_EXPERIENCE_PHRASES) {
    const rx = buildAliasRegex(phrase);
    if (rx.test(factualLower) && !rx.test(origLower) && !rx.test(resumeLower)) {
      violations.push(`Rewritten bullet adds unsupported experience/outcome phrase "${phrase}".`);
    }
  }

  // 6. Check proper nouns / capitalized non-initial tokens not present in source resume
  const nonInitialTokens = factualRewritten.split(/\s+/).slice(1);
  for (const rawTok of nonInitialTokens) {
    const clean = rawTok.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+#.-]+$/g, '');
    if (clean.length >= 3 && /^[A-Z][A-Za-z0-9+#.-]*$/.test(clean) && !REWRITE_STOPWORDS.has(clean.toLowerCase())) {
      const rx = buildAliasRegex(clean);
      if (!rx.test(orig) && !rx.test(sourceResume)) {
        violations.push(`Rewritten bullet introduces unverified proper noun/entity "${clean}".`);
      }
    }
  }

  // 7. Grounding ratio check: content words in rewrite must stay anchored to the original bullet (or source resume)
  const sourceStems = new Set(
    `${orig} ${sourceResume}`
      .split(/[^A-Za-z0-9+#-]+/)
      .map(stemToken)
      .filter((s) => s.length >= 3),
  );
  const origBulletStems = new Set(
    orig
      .split(/[^A-Za-z0-9+#-]+/)
      .map(stemToken)
      .filter((s) => s.length >= 3),
  );

  const rewrittenContentTokens = factualRewritten
    .split(/[^A-Za-z0-9+#-]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 3 && !REWRITE_STOPWORDS.has(w) && !/^\d+$/.test(w));

  const novelNotInResume = [];
  const novelNotInBullet = [];
  for (const tok of rewrittenContentTokens) {
    const st = stemToken(tok);
    if (!sourceStems.has(st) && !resumeLower.includes(tok)) {
      novelNotInResume.push(tok);
    }
    if (!origBulletStems.has(st) && !origLower.includes(tok)) {
      novelNotInBullet.push(tok);
    }
  }

  if (novelNotInResume.length > 0) {
    violations.push(
      `Rewritten bullet introduces ${novelNotInResume.length} ungrounded term(s) absent from source resume (${novelNotInResume.slice(0, 4).join(', ')}).`,
    );
  }
  // Even if words appeared elsewhere in the resume, a single-bullet rewrite must stay strictly anchored to that bullet (no cross-role grafting).
  if (novelNotInBullet.length > 1) {
    violations.push(
      `Rewritten bullet adds facts not present in the original bullet (${novelNotInBullet.slice(0, 4).join(', ')}).`,
    );
  }

  return {
    valid: violations.length === 0,
    violations,
  };
}

export function replaceBulletInResume(resumeText, originalBulletText, newBulletText) {
  const lines = String(resumeText || '').split(/\r?\n/);
  const targetTrimmed = String(originalBulletText || '').trim();
  const cleanNew = String(newBulletText || '').replace(/^(?:[-•*▪▸]|\d+\.)\s+/, '').trim();

  let replaced = false;
  const updated = lines.map((line) => {
    if (replaced) return line;
    const match = line.match(/^(\s*(?:[-•*▪▸]|\d+\.)\s+)(.+)$/);
    if (match && match[2].trim() === targetTrimmed) {
      replaced = true;
      return `${match[1]}${cleanNew}`;
    }
    return line;
  });

  return {
    replaced,
    resumeText: updated.join('\n'),
  };
}

export function applyVerifiedBulletRewrite({ resumeText, originalBullet, newBullet, jdText = '' }) {
  const check = verifyFactPreservingRewrite({
    originalBullet,
    rewrittenBullet: newBullet,
    resumeText,
    jdText,
  });
  if (!check.valid) {
    return {
      replaced: false,
      blocked: true,
      violations: check.violations,
      resumeText,
    };
  }
  const res = replaceBulletInResume(resumeText, originalBullet, newBullet);
  return {
    ...res,
    blocked: false,
    violations: [],
  };
}
