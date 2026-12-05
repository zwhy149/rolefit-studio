import {
  PRESET_SCENARIOS,
  analyzeMatch,
  applyVerifiedBulletRewrite,
  buildFactPreservingRewrite,
  buildScorecardMarkdown,
  exportAtsResume,
  verifyFactPreservingRewrite,
} from './core/index.js';
import { StudioHostBridge } from './anna-bridge.js';

const PRESET_SHORT_LABELS = [
  { en: 'Software Eng', zh: '软件工程' },
  { en: 'Product Mgr', zh: '产品经理' },
  { en: 'Marketing', zh: '市场增长' },
];

const I18N = {
  en: {
    subtitle: 'Match your resume to any job, polish bullets truthfully, and prep for interviews.',
    annaConnected: 'Anna Connected',
    standaloneMode: 'Local Mode',
    sourcesQuick: 'Sources',
    presets: 'Try a sample:',
    clearBtn: 'Start Blank',
    step1Title: 'Target Job',
    step2Title: 'Your Resume',
    uploadResume: 'Upload .md/.txt',
    fetchBtn: 'Fetch Job',
    roleLabel: 'Job Title',
    companyLabel: 'Company',
    jdLabel: 'Job Description',
    analyzeBtn: 'Analyze & Suggest Edits',
    saveTrackerBtn: 'Save Role',
    tabMatch: '1. Match',
    tabBullets: '2. Polish',
    tabPrep: '3. Company & Prep',
    tabExport: '4. Export & Sources',
  },
  zh: {
    subtitle: '一键体检简历与岗位匹配度、诚信润色经历，并快速备战公司调研与面试。',
    annaConnected: '已连接 Anna',
    standaloneMode: '本地模式',
    sourcesQuick: '数据说明',
    presets: '示例岗位：',
    clearBtn: '空白开始',
    step1Title: '目标岗位',
    step2Title: '你的简历',
    uploadResume: '导入 .md/.txt',
    fetchBtn: '抓取链接',
    roleLabel: '职位名称',
    companyLabel: '目标公司',
    jdLabel: '岗位描述 JD',
    analyzeBtn: '一键体检并生成改写建议',
    saveTrackerBtn: '保存岗位',
    tabMatch: '1. 匹配体检',
    tabBullets: '2. 简历精修',
    tabPrep: '3. 公司与面试',
    tabExport: '4. 导出与来源',
  },
};

const bridge = new StudioHostBridge();

function buildDefaultProvenance(preset) {
  return {
    jd: {
      kind: 'demo',
      label: `Sample: ${preset.companyName}`,
      pipeline: 'Built-in Synthetic Sample (src/core/presets.js)',
      sourceUrl: '',
      verifiedAt: null,
      citations: [],
    },
    resume: {
      kind: 'demo',
      label: 'Sample Resume',
      pipeline: 'Built-in Synthetic Sample',
      verifiedAt: null,
    },
    lastLlmModel: null,
  };
}

const state = {
  lang: 'en',
  activePresetId: PRESET_SCENARIOS[0].id,
  activeTab: 'match',
  roleTitle: PRESET_SCENARIOS[0].roleTitle,
  companyName: PRESET_SCENARIOS[0].companyName,
  jdText: PRESET_SCENARIOS[0].jdText,
  resumeText: PRESET_SCENARIOS[0].resumeText,
  resumeHistory: [],
  dataProvenance: buildDefaultProvenance(PRESET_SCENARIOS[0]),
  lastExtractionReceipt: null,
  analysis: null,
  usedExecuta: false,
  aiRewrites: [],
  filteredHallucinationCount: 0,
  executiveSummary: '',
  companyIntel: null,
  prepKit: null,
  savedApplications: [],
  busy: false,
};

const el = (id) => document.getElementById(id);

function showToast(msg, kind = 'info') {
  const node = el('statusToast');
  if (!node) return;
  node.textContent = msg;
  node.className = `status-toast ${kind}`;
}

function clearToast() {
  const node = el('statusToast');
  if (node) node.className = 'status-toast hidden';
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'web-source';
  }
}

function formatShortTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  } catch {
    return String(iso);
  }
}

function formatLineCite(prefix, lines) {
  if (!Array.isArray(lines) || lines.length === 0) return '';
  return `${prefix} L${lines.slice(0, 2).join(',L')}`;
}

function pushResumeSnapshot() {
  state.resumeHistory.push(state.resumeText);
  if (state.resumeHistory.length > 15) state.resumeHistory.shift();
}

function undoLastResumeEdit() {
  if (state.resumeHistory.length === 0) return;
  state.resumeText = state.resumeHistory.pop();
  el('resumeInput').value = state.resumeText;
  runDeterministicScoreOnly();
  bridge.saveState(state);
  showToast(`Undid last resume edit. Current Match Score: ${state.analysis.matchScore}/100.`, 'info');
}

async function copyCurrentResume() {
  const text = exportAtsResume(state.resumeText, 'markdown');
  if (!text.trim()) {
    showToast('Your resume is empty.', 'error');
    return;
  }
  try {
    await navigator.clipboard?.writeText(text);
    showToast('Copied your tailored resume to clipboard!', 'success');
  } catch {
    showToast('Clipboard blocked by browser — use Download (.md / .txt) in Export tab.', 'info');
  }
}

function updateInputStatsAndProvenance() {
  const jdLines = state.jdText.trim() ? state.jdText.trim().split(/\r?\n/).length : 0;
  const resLines = state.resumeText.trim() ? state.resumeText.trim().split(/\r?\n/).length : 0;
  const resBullets = state.analysis?.bulletAudits?.length ?? 0;

  if (el('jdStatsBadge')) el('jdStatsBadge').textContent = `${jdLines} lines`;
  if (el('resumeStatsBadge')) el('resumeStatsBadge').textContent = `${resLines} lines · ${resBullets} bullets`;

  const provNode = el('provenanceCompact');
  if (provNode) {
    const jdProv = state.dataProvenance?.jd || { kind: 'user', label: 'Your JD' };
    const resProv = state.dataProvenance?.resume || { kind: 'user', label: 'Your Resume' };
    const jdClass = jdProv.kind === 'verified_url' ? 'verified' : jdProv.kind === 'demo' ? 'demo' : 'user';
    const resClass = resProv.kind === 'demo' ? 'demo' : resProv.kind === 'user_file' ? 'verified' : 'user';

    provNode.innerHTML = `
      <span class="prov-pill ${jdClass}">
        ${jdProv.kind === 'verified_url' ? '✓ ' : jdProv.kind === 'demo' ? '' : '✎ '}${escapeHtml(jdProv.label)}
        ${jdProv.sourceUrl ? `<a class="prov-link" href="${escapeHtml(jdProv.sourceUrl)}" target="_blank" rel="noopener noreferrer">↗</a>` : ''}
      </span>
      <span class="prov-pill ${resClass}">${resProv.kind === 'demo' ? 'Sample Resume' : '✓ Private Resume'}</span>
    `;
  }

  const receiptNode = el('extractionReceipt');
  if (receiptNode) {
    if (state.lastExtractionReceipt) {
      const r = state.lastExtractionReceipt;
      receiptNode.className = 'extraction-receipt';
      receiptNode.innerHTML = `
        <strong>✓ Verified Job Extracted:</strong> ${escapeHtml(r.roleTitle || 'Job Posting')}${r.company ? ` @ <b>${escapeHtml(r.company)}</b>` : ''}${r.location ? ` (${escapeHtml(r.location)})` : ''}
        · <span style="color:var(--text-secondary);">${escapeHtml(r.pipeline)} · ${r.charCount} chars</span>
        ${r.finalUrl ? ` · <a class="prov-link" href="${escapeHtml(r.finalUrl)}" target="_blank" rel="noopener noreferrer">Open Link ↗</a>` : ''}
      `;
    } else {
      receiptNode.className = 'extraction-receipt hidden';
      receiptNode.innerHTML = '';
    }
  }
}

function applyLocaleLabels() {
  const t = I18N[state.lang] || I18N.en;
  el('brandSubtitle').textContent = t.subtitle;
  el('runtimeBadgeText').textContent = bridge.connected ? t.annaConnected : t.standaloneMode;
  el('sourcesQuickBtn').textContent = t.sourcesQuick;
  el('presetLabel').textContent = t.presets;
  el('clearWorkspaceBtn').textContent = t.clearBtn;
  if (el('step1Title')) el('step1Title').textContent = t.step1Title;
  if (el('step2Title')) el('step2Title').textContent = t.step2Title;
  el('uploadResumeBtn').textContent = t.uploadResume;
  el('fetchUrlBtn').textContent = t.fetchBtn;
  el('roleTitleLabel').textContent = t.roleLabel;
  el('companyNameLabel').textContent = t.companyLabel;
  el('jdFieldLabel').textContent = t.jdLabel;
  el('runAnalyzeBtn').textContent = t.analyzeBtn;
  el('saveAppBtn').textContent = t.saveTrackerBtn;
  el('langToggleBtn').textContent = state.lang === 'en' ? '中文' : 'EN';
  renderPresetButtons();
  updateTabButtonLabels();
}

function updateTabButtonLabels() {
  const t = I18N[state.lang] || I18N.en;
  const scoreBadge = state.analysis ? `<span class="tab-count">${state.analysis.matchScore}</span>` : '';
  const polishCount = state.analysis?.bulletAudits?.filter((b) => b.tier !== 'strong').length || 0;
  const bulletsBadge = polishCount > 0 ? `<span class="tab-count">${polishCount}</span>` : '';

  el('tabBtnMatch').innerHTML = `${escapeHtml(t.tabMatch)} ${scoreBadge}`;
  el('tabBtnBullets').innerHTML = `${escapeHtml(t.tabBullets)} ${bulletsBadge}`;
  el('tabBtnPrep').textContent = t.tabPrep;
  el('tabBtnExport').textContent = t.tabExport;
}

function renderPresetButtons() {
  const wrap = el('presetButtons');
  wrap.innerHTML = PRESET_SCENARIOS.map((p, idx) => {
    const shortName = PRESET_SHORT_LABELS[idx]?.[state.lang] || p.label;
    return `<button type="button" class="btn btn-preset ${state.activePresetId === p.id ? 'active' : ''}" data-preset="${escapeHtml(p.id)}" title="${escapeHtml(p.roleTitle)} @ ${escapeHtml(p.companyName)}">${escapeHtml(shortName)}</button>`;
  }).join('');

  wrap.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = PRESET_SCENARIOS.find((s) => s.id === btn.dataset.preset);
      if (!found) return;
      state.activePresetId = found.id;
      state.roleTitle = found.roleTitle;
      state.companyName = found.companyName;
      state.jdText = found.jdText;
      state.resumeText = found.resumeText;
      state.resumeHistory = [];
      state.dataProvenance = buildDefaultProvenance(found);
      state.lastExtractionReceipt = null;
      state.aiRewrites = [];
      state.filteredHallucinationCount = 0;
      state.executiveSummary = '';
      state.companyIntel = null;
      state.prepKit = null;
      syncInputsFromState();
      runDeterministicScoreOnly();
      renderPresetButtons();
      showToast(`Loaded demo sample: ${found.roleTitle} @ ${found.companyName}`, 'info');
    });
  });
}

function syncInputsFromState() {
  el('roleTitleInput').value = state.roleTitle;
  el('companyNameInput').value = state.companyName;
  el('jdInput').value = state.jdText;
  el('resumeInput').value = state.resumeText;
}

function pullStateFromInputs() {
  state.roleTitle = el('roleTitleInput').value.trim();
  state.companyName = el('companyNameInput').value.trim();
  state.jdText = el('jdInput').value;
  state.resumeText = el('resumeInput').value;
}

function runDeterministicScoreOnly() {
  pullStateFromInputs();
  state.analysis = analyzeMatch({
    resumeText: state.resumeText,
    jdText: state.jdText,
    roleTitle: state.roleTitle,
    company: state.companyName,
  });
  if (!state.roleTitle && state.analysis.job.roleTitle && state.jdText.trim()) {
    state.roleTitle = state.analysis.job.roleTitle;
    el('roleTitleInput').value = state.roleTitle;
  }
  if (!state.companyName && state.analysis.job.company && state.jdText.trim()) {
    state.companyName = state.analysis.job.company;
    el('companyNameInput').value = state.companyName;
  }
  updateInputStatsAndProvenance();
  updateTabButtonLabels();
  renderWorkspace();
}

/**
 * Strictly fact-preserving deterministic rewrite suggestions.
 * NEVER injects missing JD skills, denied skills, fabricated metrics, or new work experience.
 */
function buildFallbackBulletSuggestions(analysis, resumeText, jdText) {
  const candidates = analysis.weakestBullets.filter((b) => b.tier !== 'strong').slice(0, 4);
  const results = [];

  for (const b of candidates) {
    const rewritten = buildFactPreservingRewrite(b);
    if (!rewritten || rewritten.trim() === b.text.trim()) continue;
    const check = verifyFactPreservingRewrite({
      originalBullet: b.text,
      rewrittenBullet: rewritten,
      resumeText,
      jdText,
    });
    if (check.valid) {
      results.push({
        original: b.text,
        rewritten,
        factVerified: true,
        source: 'deterministic',
        rationale: b.hasMetric
          ? `Tightened wording from Resume L${b.lineNumber} while keeping 100% of your original facts.`
          : `Tightened phrasing from Resume L${b.lineNumber} with a neutral bracketed prompt — add your own verified number only if you have one.`,
      });
    }
  }
  return results;
}

function sanitizeAndVerifyAiRewrites(rawRewrites, analysis, resumeText, jdText) {
  const bulletByText = new Map(analysis.bulletAudits.map((b) => [b.text.trim(), b]));
  const verified = [];
  let rejectedCount = 0;

  for (const item of Array.isArray(rawRewrites) ? rawRewrites : []) {
    const orig = String(item?.original || '').trim();
    const rewritten = String(item?.rewritten || '').trim();
    if (!orig || !rewritten || !bulletByText.has(orig)) continue;

    const bullet = bulletByText.get(orig);
    const check = verifyFactPreservingRewrite({
      originalBullet: orig,
      rewrittenBullet: rewritten,
      resumeText,
      jdText,
    });

    if (check.valid) {
      verified.push({
        original: orig,
        rewritten,
        factVerified: true,
        source: 'llm_verified',
        rationale: String(item?.rationale || `Grounded polish for Resume L${bullet.lineNumber}.`).trim(),
      });
    } else {
      rejectedCount += 1;
      const safeRewrite = buildFactPreservingRewrite(bullet);
      if (safeRewrite && safeRewrite.trim() !== orig) {
        const safeCheck = verifyFactPreservingRewrite({
          originalBullet: orig,
          rewrittenBullet: safeRewrite,
          resumeText,
          jdText,
        });
        if (safeCheck.valid) {
          verified.push({
            original: orig,
            rewritten: safeRewrite,
            factVerified: true,
            source: 'guardrail_fallback',
            rationale: `Auto-protected Resume L${bullet.lineNumber}: removed unverified additions to strictly preserve your original facts.`,
          });
        }
      }
    }
  }

  return {
    rewrites: verified.length > 0 ? verified : buildFallbackBulletSuggestions(analysis, resumeText, jdText),
    rejectedCount,
  };
}

async function runFullAnalysisAndAiTailor() {
  if (state.busy) return;
  pullStateFromInputs();
  if (!state.jdText.trim() || !state.resumeText.trim()) {
    showToast('Please provide both a Job Description and your Resume text.', 'error');
    return;
  }

  state.busy = true;
  el('runAnalyzeBtn').disabled = true;
  showToast('Checking skill match & generating fact-checked bullet suggestions…', 'info');

  try {
    try {
      const execRes = await bridge.invokeEngine('analyze_match', {
        resumeText: state.resumeText,
        jdText: state.jdText,
        roleTitle: state.roleTitle,
        company: state.companyName,
      });
      if (execRes.usedExecuta && execRes.data && execRes.data.methodology?.engineVersion === '1.0.7') {
        state.analysis = execRes.data;
        state.usedExecuta = true;
      } else {
        state.analysis = analyzeMatch({
          resumeText: state.resumeText,
          jdText: state.jdText,
          roleTitle: state.roleTitle,
          company: state.companyName,
        });
        state.usedExecuta = Boolean(execRes.usedExecuta);
      }
    } catch {
      state.analysis = analyzeMatch({
        resumeText: state.resumeText,
        jdText: state.jdText,
        roleTitle: state.roleTitle,
        company: state.companyName,
      });
      state.usedExecuta = false;
    }

    await bridge.updateWindowTitle(`RoleFit (${state.analysis.matchScore}/100) — ${state.analysis.job.roleTitle}`);

    if (bridge.connected) {
      const weakBullets = state.analysis.weakestBullets
        .filter((b) => b.tier !== 'strong')
        .slice(0, 4)
        .map((b) => ({ lineNumber: b.lineNumber, text: b.text }));

      const verifiedResumeSkills = [
        ...state.analysis.keywords.matchedMustHave.map((s) => s.label),
        ...state.analysis.keywords.matchedPreferred.map((s) => s.label),
      ];
      const forbiddenSkills = [
        ...state.analysis.keywords.missingMustHave.map((s) => s.label),
        ...state.analysis.keywords.missingPreferred.map((s) => s.label),
        ...(state.analysis.keywords.deniedSkills || []).map((s) => s.label),
      ];

      const sys = [
        'You are RoleFit Coach, a strict fact-preserving resume editor.',
        'ABSOLUTE FACT-PRESERVATION RULES:',
        '1. Rewrite each bullet ONLY by tightening passive wording ("Worked on", "Responsible for", "Helped with") and improving clarity using EXCLUSIVELY facts, tools, skills, actions, and scope already explicitly present in that exact original bullet.',
        '2. NEVER add ANY new work experience, responsibility, project, skill, technology, tool, leadership claim (e.g., do NOT turn "helped/assisted" into "led/architected/spearheaded"), workflow, or metric not already stated in the original bullet.',
        '3. NEVER insert any skill from forbiddenToAddSkills (missing or explicitly denied skills).',
        '4. If the original bullet lacks a metric, keep the factual text intact and optionally append ONLY "([add verified metric])" — NEVER invent numbers, percentages, teams, or business outcomes.',
        'Return ONLY valid JSON: {"executiveSummary": "2 crisp, honest sentences summarizing verified strengths and genuine gaps without claiming missing/denied skills", "rewrites": [{"original": "exact original bullet string", "rewritten": "strictly fact-preserving polished bullet", "rationale": "1 short sentence explaining wording improvement"}]}',
      ].join('\n');

      const usr = JSON.stringify({
        targetRole: state.analysis.job.roleTitle,
        company: state.analysis.job.company,
        matchScore: state.analysis.matchScore,
        verifiedResumeSkills,
        forbiddenToAddSkills: [...new Set(forbiddenSkills)],
        bulletsToPolish: weakBullets,
      });

      const { data, model } = await bridge.completeJson(sys, usr, 2000);
      state.dataProvenance.lastLlmModel = model;
      state.executiveSummary = String(data?.executiveSummary || '').trim();

      const checked = sanitizeAndVerifyAiRewrites(
        data?.rewrites,
        state.analysis,
        state.resumeText,
        state.jdText,
      );
      state.aiRewrites = checked.rewrites;
      state.filteredHallucinationCount = checked.rejectedCount;

      showToast(
        `Match: ${state.analysis.matchScore}/100 (${state.analysis.grade}) · Ready with ${state.aiRewrites.length} fact-checked bullet edits.`,
        'success',
      );
    } else {
      const deniedCount = (state.analysis.keywords.deniedSkills || []).filter((s) => s.tier !== 'resume_only').length;
      state.executiveSummary = `Your resume matches ${state.analysis.keywords.matchedMustHave.length} of ${state.analysis.job.mustHaveSkills.length} must-have skills (${state.analysis.matchScore}/100 — ${state.analysis.grade}).${deniedCount > 0 ? ` ${deniedCount} explicitly denied skill(s) received 0 credit.` : ''}`;
      state.aiRewrites = buildFallbackBulletSuggestions(state.analysis, state.resumeText, state.jdText);
      state.filteredHallucinationCount = 0;
      showToast(
        `Score: ${state.analysis.matchScore}/100 (${state.analysis.grade}) · Generated ${state.aiRewrites.length} fact-checked wording suggestions.`,
        'success',
      );
    }

    updateInputStatsAndProvenance();
    updateTabButtonLabels();
    await bridge.saveState(state);
    renderWorkspace();
  } catch (err) {
    state.aiRewrites = buildFallbackBulletSuggestions(
      state.analysis || analyzeMatch({ resumeText: state.resumeText, jdText: state.jdText }),
      state.resumeText,
      state.jdText,
    );
    updateTabButtonLabels();
    renderWorkspace();
    showToast(`Scored (${state.analysis?.matchScore ?? '--'}/100). Note: ${err.message}`, 'info');
  } finally {
    state.busy = false;
    el('runAnalyzeBtn').disabled = false;
  }
}

async function runCompanyIntel() {
  if (state.busy) return;
  pullStateFromInputs();
  const company = state.companyName || state.analysis?.job?.company || 'Target Company';
  const role = state.roleTitle || state.analysis?.job?.roleTitle || 'Target Role';

  state.busy = true;
  renderWorkspace();
  showToast(`Researching ${company} via live web search…`, 'info');

  try {
    if (bridge.connected) {
      let searchMeta = { query: '', retrievedAt: new Date().toISOString(), results: [] };
      try {
        searchMeta = await bridge.searchCompanyWeb(company, role);
      } catch {
        searchMeta = { query: `${company} ${role}`, retrievedAt: new Date().toISOString(), results: [] };
      }

      const numberedSources = searchMeta.results.slice(0, 6).map((s, idx) => ({
        ref: `[${idx + 1}]`,
        title: s.title || s.url,
        url: s.url,
        snippet: s.snippet || '',
      }));

      const sys = [
        'You are an evidence-grounded career intelligence analyst.',
        numberedSources.length > 0
          ? 'Summarize webSearchResults and JD into a concise brief with inline citations [1], [2]. Never invent unverified company facts.'
          : 'No external web results were returned; analyze ONLY the JD text and state clearly that this brief is derived solely from the job description.',
        'Return ONLY valid JSON: {"companySnapshot": "concise paragraph with inline [1], [2] citations", "whatHiringManagerCaresAbout": ["point 1", "point 2", "point 3"], "smartQuestionsToAsk": ["question 1", "question 2", "question 3"]}',
      ].join('\n');

      const usr = JSON.stringify({
        company,
        role,
        webSearchResults: numberedSources,
        jdExcerpt: state.jdText.slice(0, 3000),
      });

      const { data, model } = await bridge.completeJson(sys, usr, 1800);
      state.dataProvenance.lastLlmModel = model;
      state.companyIntel = {
        companySnapshot: data.companySnapshot || '',
        priorities: Array.isArray(data.whatHiringManagerCaresAbout) ? data.whatHiringManagerCaresAbout : [],
        questions: Array.isArray(data.smartQuestionsToAsk) ? data.smartQuestionsToAsk : [],
        sources: searchMeta.results.slice(0, 6),
        query: searchMeta.query,
        retrievedAt: searchMeta.retrievedAt,
        verificationMode: searchMeta.results.length > 0 ? 'live_web_cited' : 'jd_only_inferred',
      };
      showToast(
        searchMeta.results.length > 0
          ? `Company brief ready with ${searchMeta.results.length} verified web sources.`
          : 'Generated JD-only brief (no live web hits returned).',
        'success',
      );
    } else {
      const jd = state.analysis?.job || { mustHaveSkills: [], workMode: 'Unspecified' };
      state.companyIntel = {
        companySnapshot: `[JD-Only Analysis] ${company} is hiring for ${role} (${jd.workMode}), focusing on ${jd.mustHaveSkills.slice(0, 4).map((s) => s.label).join(', ') || 'core domain delivery'}. Open inside Anna AI OS to fetch live cited company news.`,
        priorities: [
          `Hands-on experience across ${jd.mustHaveSkills.slice(0, 3).map((s) => s.label).join(', ') || 'the required stack'}.`,
          'Clear examples of measurable outcomes from your past projects.',
          'Ability to collaborate clearly across engineering and product partners.',
        ],
        questions: [
          `What is the main priority for the ${role} hire in the first 90 days?`,
          `How does ${company} define strong performance at the 6-month mark?`,
          'What technical or product trade-offs is the team navigating right now?',
        ],
        sources: [],
        query: '',
        retrievedAt: new Date().toISOString(),
        verificationMode: 'jd_only_inferred',
      };
      showToast('Generated JD-only company brief (connect Anna AI OS for live web sources).', 'info');
    }
  } catch (err) {
    showToast(`Company research error: ${err.message}`, 'error');
  } finally {
    state.busy = false;
    renderWorkspace();
  }
}

async function runOutreachAndInterviewKit() {
  if (state.busy) return;
  pullStateFromInputs();
  if (!state.analysis) runDeterministicScoreOnly();

  state.busy = true;
  renderWorkspace();
  showToast('Drafting honest hiring-manager message & interview prep…', 'info');

  try {
    const company = state.analysis.job.company;
    const role = state.analysis.job.roleTitle;
    const topMatched = state.analysis.keywords.matchedMustHave.slice(0, 5).map((s) => s.label);
    const deniedLabels = (state.analysis.keywords.deniedSkills || []).map((s) => s.label);

    if (bridge.connected) {
      const sys = [
        'You are a practical hiring manager and interview coach.',
        'STRICT HONESTY RULE: Ground every claim strictly in the candidate resume. NEVER claim the candidate has any skill listed in explicitlyDeniedSkills or missingSkills. Keep coldDm concise (<110 words).',
        'Return ONLY valid JSON: {"coldDm": "<110 word note", "coverHook": "1 short cover-letter opening paragraph", "interviewQuestions": [{"question": "role-specific question", "whatTheyTest": "what the interviewer looks for", "storyAnchor": "exact verified bullet/project from resume to cite"}]}',
      ].join('\n');

      const usr = JSON.stringify({
        role,
        company,
        matchedSkills: topMatched,
        missingSkills: state.analysis.keywords.missingMustHave.map((s) => s.label),
        explicitlyDeniedSkills: deniedLabels,
        resumeText: state.resumeText.slice(0, 4000),
        jdText: state.jdText.slice(0, 3000),
      });

      const { data, model } = await bridge.completeJson(sys, usr, 2200);
      state.dataProvenance.lastLlmModel = model;
      state.prepKit = {
        coldDm: data.coldDm || '',
        coverHook: data.coverHook || '',
        interviewQuestions: Array.isArray(data.interviewQuestions) ? data.interviewQuestions : [],
      };
      showToast('Outreach note & interview prep ready.', 'success');
    } else {
      state.prepKit = {
        coldDm: `Hi [Hiring Manager] — saw ${company} is hiring a ${role}. My background aligns closely with ${topMatched.slice(0, 3).join(', ') || 'your core stack'} as highlighted on my resume. Would love to connect if helpful!`,
        coverHook: `I'm excited to apply for ${role} at ${company}, bringing verified hands-on experience in ${topMatched.join(', ') || 'the core skills listed on my resume'}.`,
        interviewQuestions: [
          {
            question: `Walk me through a project from your resume involving ${topMatched[0] || 'your core work'}.`,
            whatTheyTest: 'Real ownership, trade-offs, and technical depth.',
            storyAnchor: state.analysis.bulletAudits[0]
              ? `Resume L${state.analysis.bulletAudits[0].lineNumber}: "${state.analysis.bulletAudits[0].text}"`
              : 'Use your strongest recent experience bullet.',
          },
          {
            question: `How would you ramp up on ${state.analysis.keywords.missingMustHave[0]?.label || 'unfamiliar tools'} in your first 30 days?`,
            whatTheyTest: 'Honesty about skill gaps and structured ramp-up plan.',
            storyAnchor: 'Be transparent about the gap and reference how you learned an adjacent tool on your resume.',
          },
        ],
      };
      showToast('Generated structured outreach note & interview questions.', 'info');
    }
  } catch (err) {
    showToast(`Prep kit error: ${err.message}`, 'error');
  } finally {
    state.busy = false;
    renderWorkspace();
  }
}

function insertMissingSkillIntoResume(skillLabel) {
  pullStateFromInputs();
  // Safety: never allow inserting a skill that is explicitly denied in the resume
  const denied = (state.analysis?.keywords?.deniedSkills || []).find(
    (s) => s.label.toLowerCase() === skillLabel.toLowerCase(),
  );
  if (denied) {
    showToast(`"${skillLabel}" is explicitly denied in your resume (Line ${denied.deniedLines?.[0] || '?'}). Not added.`, 'error');
    return;
  }

  pushResumeSnapshot();
  const lines = state.resumeText.split(/\r?\n/);
  const skillHeaderIdx = lines.findIndex((l) => /^(?:#{1,4}\s*)?(?:technical\s+)?skills\b/i.test(l.trim()));

  if (skillHeaderIdx !== -1 && skillHeaderIdx + 1 < lines.length) {
    const nextLine = lines[skillHeaderIdx + 1].trim();
    if (nextLine && !nextLine.toLowerCase().includes(skillLabel.toLowerCase())) {
      lines[skillHeaderIdx + 1] = `${lines[skillHeaderIdx + 1].replace(/\s+$/, '')}, ${skillLabel}`;
    }
  } else {
    lines.push('', '## Skills', skillLabel);
  }

  state.resumeText = lines.join('\n');
  if (state.dataProvenance?.resume?.kind === 'demo') {
    state.dataProvenance.resume = {
      kind: 'user',
      label: 'Tailored Resume',
      pipeline: 'Workspace Editor',
      verifiedAt: new Date().toISOString(),
    };
  }
  el('resumeInput').value = state.resumeText;
  runDeterministicScoreOnly();
  bridge.saveState(state);
  showToast(`Added "${skillLabel}" to Skills (you can Undo anytime in 2. Polish). Score: ${state.analysis.matchScore}/100.`, 'success');
}

function renderMatchTab(container) {
  const a = state.analysis;
  const circumference = 2 * Math.PI * 44;
  const dashOffset = circumference - (a.matchScore / 100) * circumference;
  const ringColor =
    a.matchScore >= 82
      ? 'var(--success)'
      : a.matchScore >= 66
        ? 'var(--brand)'
        : a.matchScore >= 48
          ? 'var(--warn)'
          : 'var(--danger)';

  const deniedJdSkills = (a.keywords.deniedSkills || []).filter((s) => s.tier !== 'resume_only');
  const unmentionedMissingMust = a.keywords.missingMustHave.filter((s) => !s.explicitlyDenied);
  const unmentionedMissingPref = a.keywords.missingPreferred.filter((s) => !s.explicitlyDenied);

  const matchedMustHtml = a.keywords.matchedMustHave.length
    ? a.keywords.matchedMustHave
        .map((s) => {
          const cite = [formatLineCite('Res', s.resumeLines), formatLineCite('JD', s.jdLines)].filter(Boolean).join('↔');
          return `<span class="skill-chip matched">✓ ${escapeHtml(s.label)} ${cite ? `<span class="cite-tag">${escapeHtml(cite)}</span>` : ''}</span>`;
        })
        .join('')
    : `<span class="helper-note" style="margin:0;">No must-have skills matched yet.</span>`;

  const missingMustHtml = unmentionedMissingMust.length
    ? unmentionedMissingMust
        .map((s) => {
          const jdCite = formatLineCite('JD', s.jdLines);
          return `<button type="button" class="skill-chip missing" data-add-skill="${escapeHtml(s.label)}" title="Only click if you genuinely have this skill">+ ${escapeHtml(s.label)} ${jdCite ? `<span class="cite-tag">${escapeHtml(jdCite)}</span>` : ''}</button>`;
        })
        .join('')
    : deniedJdSkills.length > 0
      ? `<span class="helper-note" style="margin:0;">All other must-have skills are matched (see explicitly denied skills above).</span>`
      : `<span class="skill-chip matched">✓ All Must-Have Skills Covered</span>`;

  const bonusHtml = [
    ...a.keywords.matchedPreferred.map((s) => {
      const cite = formatLineCite('Res', s.resumeLines);
      return `<span class="skill-chip matched">✓ ${escapeHtml(s.label)} ${cite ? `<span class="cite-tag">${escapeHtml(cite)}</span>` : ''}</span>`;
    }),
    ...unmentionedMissingPref.map((s) => {
      const jdCite = formatLineCite('JD', s.jdLines);
      return `<button type="button" class="skill-chip bonus" data-add-skill="${escapeHtml(s.label)}">+ ${escapeHtml(s.label)} ${jdCite ? `<span class="cite-tag">${escapeHtml(jdCite)}</span>` : ''}</button>`;
    }),
  ].join('');

  container.innerHTML = `
    <div class="score-hero-card">
      <div class="role-context-bar">
        <div class="role-context-title">
          ${escapeHtml(a.job.roleTitle)} <span style="color:var(--text-muted);font-weight:500;">@ ${escapeHtml(a.job.company)}</span>
        </div>
        <span class="stats-pill">${escapeHtml(a.job.workMode !== 'Unspecified' ? a.job.workMode : 'Role Check')}</span>
      </div>
      <div class="score-hero">
        <div class="gauge-wrap">
          <svg class="gauge-svg" viewBox="0 0 110 110">
            <circle class="gauge-track" cx="55" cy="55" r="44"></circle>
            <circle class="gauge-fill" cx="55" cy="55" r="44" style="stroke:${ringColor}" stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}"></circle>
          </svg>
          <div class="gauge-center">
            <span class="gauge-score">${a.matchScore}</span>
            <span class="gauge-sub" style="color:${ringColor}">${escapeHtml(a.grade)}</span>
          </div>
        </div>
        <div class="breakdown-list">
          <div class="metric-item">
            <div class="metric-head"><span>Skills Match (45%)</span><span>${a.breakdown.hardSkills}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.hardSkills}%"></div></div>
          </div>
          <div class="metric-item">
            <div class="metric-head"><span>Must-Haves (25%)</span><span>${a.breakdown.mustHaveAlignment}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.mustHaveAlignment}%"></div></div>
          </div>
          <div class="metric-item">
            <div class="metric-head"><span>Bullet Impact (20%)</span><span>${a.breakdown.impactQuantification}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.impactQuantification}%"></div></div>
          </div>
          <div class="metric-item">
            <div class="metric-head"><span>Resume Format (10%)</span><span>${a.breakdown.atsReadiness}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.atsReadiness}%"></div></div>
          </div>
        </div>
      </div>
    </div>

    ${
      state.executiveSummary
        ? `<div class="sub-card"><h3>Quick Takeaway</h3><div class="prose-box">${escapeHtml(state.executiveSummary)}</div></div>`
        : ''
    }

    ${
      deniedJdSkills.length > 0
        ? `
      <div class="sub-card denied-card">
        <div class="sub-card-head">
          <h3 style="color:var(--danger);">Explicitly Denied in Resume — 0 Match Credit (${deniedJdSkills.length})</h3>
        </div>
        <p class="helper-note" style="color:var(--text-secondary);">
          Your resume explicitly states you do not have these skills. They receive <strong>0 credit</strong> in your score and exported report.
        </p>
        <div class="chip-wrap">
          ${deniedJdSkills
            .map((s) => {
              const ref = formatLineCite('Res', s.deniedLines);
              return `<span class="skill-chip denied" title="${escapeHtml(s.evidenceSnippet || 'Explicitly denied in resume')}">✕ ${escapeHtml(s.label)} ${ref ? `<span class="cite-tag">Denied ${escapeHtml(ref)}</span>` : ''}</span>`;
            })
            .join('')}
        </div>
      </div>`
        : ''
    }

    <div class="sub-card">
      <div class="sub-card-head">
        <h3>Matched Must-Have Skills (${a.keywords.matchedMustHave.length})</h3>
        <span class="stats-pill">Resume L# ↔ JD L#</span>
      </div>
      <div class="chip-wrap">${matchedMustHtml}</div>
    </div>

    <div class="sub-card">
      <div class="sub-card-head">
        <h3>Missing Must-Have Skills (${unmentionedMissingMust.length})</h3>
        <span class="stats-pill">Only add if you truly have it</span>
      </div>
      <div class="chip-wrap">${missingMustHtml}</div>
    </div>

    ${
      bonusHtml
        ? `<div class="sub-card"><h3>Nice-to-Have / Bonus Skills</h3><div class="chip-wrap">${bonusHtml}</div></div>`
        : ''
    }

    <div class="sub-card">
      <h3>Next Steps to Improve</h3>
      <div class="priority-list">
        ${a.topPriorities
          .slice(0, 4)
          .map(
            (p) => `
          <div class="priority-row ${escapeHtml(p.severity)}">
            <strong>${escapeHtml(p.title)}</strong>
            <span>${escapeHtml(p.detail)}</span>
          </div>`,
          )
          .join('')}
      </div>
    </div>
  `;

  container.querySelectorAll('[data-add-skill]').forEach((btn) => {
    btn.addEventListener('click', () => insertMissingSkillIntoResume(btn.dataset.addSkill));
  });
}

function renderBulletsTab(container) {
  const a = state.analysis;
  const rewriteMap = new Map(state.aiRewrites.map((r) => [String(r.original || '').trim(), r]));

  container.innerHTML = `
    <div class="polish-toolbar">
      <div>
        <strong style="font-size:14px;">Fact-Checked Bullet Polish</strong>
        <div class="helper-note" style="margin:2px 0 0 0;">Tightens wording using <strong>only</strong> facts already in your resume — never adds invented skills or experience.</div>
      </div>
      <div class="polish-actions">
        <button type="button" class="btn btn-primary" id="retailorBulletsBtn" ${state.busy ? 'disabled' : ''}>✨ Suggest Edits</button>
        <button type="button" class="btn" id="undoEditBtn" ${state.resumeHistory.length === 0 ? 'disabled' : ''}>↩ Undo (${state.resumeHistory.length})</button>
        <button type="button" class="btn btn-soft" id="copyResumeTopBtn">📋 Copy Resume</button>
      </div>
    </div>

    ${
      a.bulletAudits.length === 0
        ? `<div class="sub-card"><p class="helper-note" style="margin:0;">No bullet points found in your resume yet. Start experience lines with <code>- </code> to get instant polish suggestions.</p></div>`
        : a.bulletAudits
            .map((b, idx) => {
              const proposal = rewriteMap.get(b.text.trim());
              const tierLabel = b.tier === 'strong' ? 'Strong' : b.tier === 'moderate' ? 'Good' : 'Needs Polish';
              return `
              <div class="bullet-card">
                <div class="bullet-top">
                  <span style="font-size:12px;font-weight:700;color:var(--text-secondary);">
                    <span class="cite-tag">Line ${b.lineNumber}</span> · ${b.wordCount} words
                  </span>
                  <span class="score-pill ${b.tier}">${tierLabel} · ${b.score}/100</span>
                </div>
                <p class="bullet-orig">${escapeHtml(b.text)}</p>
                ${
                  b.issues.length
                    ? `<ul class="bullet-issues">${b.issues.map((iss) => `<li>${escapeHtml(iss)}</li>`).join('')}</ul>`
                    : `<div style="font-size:12px;color:var(--success);font-weight:600;">✓ Clear verb &amp; measurable detail</div>`
                }
                ${
                  proposal
                    ? `
                  <div class="diff-proposal">
                    <span class="diff-badge">✓ FACT-CHECKED SUGGESTION · PRESERVES YOUR SOURCE FACTS</span>
                    <p>${escapeHtml(proposal.rewritten)}</p>
                    ${proposal.rationale ? `<div class="diff-rationale">${escapeHtml(proposal.rationale)}</div>` : ''}
                    <button type="button" class="btn btn-primary" data-apply-idx="${idx}">✓ Apply to Line ${b.lineNumber}</button>
                  </div>`
                    : ''
                }
              </div>`;
            })
            .join('')
    }
  `;

  el('retailorBulletsBtn')?.addEventListener('click', runFullAnalysisAndAiTailor);
  el('undoEditBtn')?.addEventListener('click', undoLastResumeEdit);
  el('copyResumeTopBtn')?.addEventListener('click', copyCurrentResume);

  container.querySelectorAll('[data-apply-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.applyIdx);
      const bullet = a.bulletAudits[idx];
      const proposal = rewriteMap.get(bullet?.text?.trim());
      if (!bullet || !proposal) return;

      const checkRes = applyVerifiedBulletRewrite({
        resumeText: state.resumeText,
        originalBullet: bullet.text,
        newBullet: proposal.rewritten,
        jdText: state.jdText,
      });

      if (checkRes.blocked) {
        showToast(`Blocked edit to protect resume accuracy: ${checkRes.violations[0]}`, 'error');
        return;
      }

      if (checkRes.replaced) {
        pushResumeSnapshot();
        state.resumeText = checkRes.resumeText;
        el('resumeInput').value = state.resumeText;
        state.aiRewrites = state.aiRewrites.filter((r) => r.original.trim() !== bullet.text.trim());
        runDeterministicScoreOnly();
        bridge.saveState(state);
        showToast(
          `Applied fact-checked edit to Line ${bullet.lineNumber}! Score: ${state.analysis.matchScore}/100 (click Undo anytime).`,
          'success',
        );
      }
    });
  });
}

function renderPrepTab(container) {
  const intel = state.companyIntel;
  const kit = state.prepKit;
  const targetCompany = state.companyName || state.analysis?.job?.company || 'Target Company';
  const dmWords = kit?.coldDm ? kit.coldDm.trim().split(/\s+/).length : 0;

  container.innerHTML = `
    <div class="sub-card">
      <div class="sub-card-head">
        <div>
          <h3>Company Research &amp; Smart Questions</h3>
          <p class="helper-note" style="margin:2px 0 0 0;">Look up <strong>${escapeHtml(targetCompany)}</strong> with clickable web citations so you sound prepared.</p>
        </div>
        <button type="button" class="btn btn-primary" id="runIntelBtn" ${state.busy ? 'disabled' : ''}>🌐 Research Company</button>
      </div>
      ${
        intel
          ? `
        <div class="verification-banner ${intel.verificationMode === 'live_web_cited' ? 'verified' : 'inferred'}">
          ${
            intel.verificationMode === 'live_web_cited'
              ? `<strong>✓ Verified Live Web Sources (${intel.sources.length}):</strong> Fetched via <code>anna.web.search</code> at ${escapeHtml(formatShortTime(intel.retrievedAt))}.`
              : `<strong>JD-Only Brief (0 external web links):</strong> Based solely on your pasted job description.`
          }
        </div>
        <div class="prose-box" style="margin-bottom:10px;">${escapeHtml(intel.companySnapshot)}</div>
        <div class="priority-list" style="margin-bottom:10px;">
          ${intel.questions.map((q) => `<div class="priority-row"><strong>Ask interviewer: “${escapeHtml(q)}”</strong></div>`).join('')}
        </div>
        ${
          intel.sources?.length
            ? `<div class="source-links">${intel.sources
                .map(
                  (s, idx) => `
                <a class="source-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">
                  <div class="source-link-head">
                    <span class="cite-num">[${idx + 1}]</span>
                    <span class="domain-pill">${escapeHtml(extractDomain(s.url))}</span>
                    <strong style="color:var(--info);">${escapeHtml(s.title || s.url)} ↗</strong>
                  </div>
                  <div style="color:var(--text-secondary);font-size:12px;">${escapeHtml((s.snippet || '').slice(0, 160))}</div>
                </a>`,
                )
                .join('')}</div>`
            : ''
        }`
          : `<p class="helper-note" style="margin:4px 0 0 0;">Click <strong>Research Company</strong> to pull key talking points and reverse-interview questions.</p>`
      }
    </div>

    <div class="sub-card">
      <div class="sub-card-head">
        <div>
          <h3>Outreach Note &amp; Interview Practice</h3>
          <p class="helper-note" style="margin:2px 0 0 0;">Short hiring-manager message + likely interview questions anchored to your real resume.</p>
        </div>
        <button type="button" class="btn btn-soft" id="runPrepBtn" ${state.busy ? 'disabled' : ''}>🎯 Draft Prep Kit</button>
      </div>
      ${
        kit
          ? `
        <div style="margin-top:8px;">
          <div class="sub-card-head">
            <strong style="font-size:12.5px;">Short Hiring Manager Note (${dmWords} words)</strong>
            <button type="button" class="btn btn-ghost" id="copyDmBtn">📋 Copy Note</button>
          </div>
          <div class="prose-box" style="margin-bottom:10px;">${escapeHtml(kit.coldDm)}</div>
          <strong style="font-size:12.5px;display:block;margin-bottom:6px;">Likely Interview Questions</strong>
          ${kit.interviewQuestions
            .map(
              (q, i) => `
            <div class="bullet-card">
              <p class="bullet-orig"><strong>Q${i + 1}: ${escapeHtml(q.question)}</strong></p>
              <div style="font-size:12px;color:var(--text-secondary);margin-bottom:3px;"><strong>What they check:</strong> ${escapeHtml(q.whatTheyTest)}</div>
              <div style="font-size:12px;color:var(--brand);"><strong>Your resume anchor:</strong> ${escapeHtml(q.storyAnchor)}</div>
            </div>`,
            )
            .join('')}
        </div>`
          : `<p class="helper-note" style="margin:4px 0 0 0;">Click <strong>Draft Prep Kit</strong> to generate a concise outreach DM and tailored interview prompts.</p>`
      }
    </div>
  `;

  el('runIntelBtn')?.addEventListener('click', runCompanyIntel);
  el('runPrepBtn')?.addEventListener('click', runOutreachAndInterviewKit);
  el('copyDmBtn')?.addEventListener('click', async () => {
    if (!kit?.coldDm) return;
    await navigator.clipboard?.writeText(kit.coldDm);
    showToast('Copied outreach note to clipboard!', 'success');
  });
}

function renderExportTab(container) {
  const jdProv = state.dataProvenance?.jd || {};
  const resProv = state.dataProvenance?.resume || {};
  const allCitations = [
    ...(jdProv.citations || []).map((c) => ({ ...c, kind: 'Job URL' })),
    ...(state.companyIntel?.sources || []).map((c) => ({ ...c, kind: 'Company Search' })),
  ];

  const scorecardMd = buildScorecardMarkdown(state.analysis, {
    executiveSummary: state.executiveSummary,
    companyBrief: state.companyIntel?.companySnapshot,
    citations: allCitations,
    outreachNote: state.prepKit?.coldDm,
    jdProvenanceLabel: jdProv.sourceUrl ? `${jdProv.label} (${jdProv.sourceUrl})` : jdProv.label,
    resumeProvenanceLabel: resProv.label,
  });

  container.innerHTML = `
    <div class="sub-card">
      <h3>Export Tailored Resume &amp; Report</h3>
      <div class="cta-bar" style="margin-top:8px;">
        <button type="button" class="btn btn-primary" id="copyResumeExportBtn">📋 Copy Resume</button>
        <button type="button" class="btn" id="downloadMdBtn">⬇ Resume (.md)</button>
        <button type="button" class="btn" id="downloadTxtBtn">⬇ Plain ATS (.txt)</button>
        <button type="button" class="btn" id="downloadReportBtn">⬇ Scorecard (.md)</button>
        <button type="button" class="btn btn-soft" id="sendChatArtifactBtn">💬 Send to Anna Chat</button>
      </div>
      <details class="scorecard-details">
        <summary>Preview full exported scorecard Markdown</summary>
        <div class="prose-box" id="scorecardPreviewBox">${escapeHtml(scorecardMd)}</div>
      </details>
    </div>

    <div class="sub-card">
      <h3>Saved Applications (${state.savedApplications.length})</h3>
      ${
        state.savedApplications.length
          ? state.savedApplications
              .map(
                (item, idx) => `
            <div class="tracker-row">
              <div>
                <strong>${escapeHtml(item.roleTitle)} @ ${escapeHtml(item.companyName)}</strong>
                <div style="font-size:12px;color:var(--text-muted);">Score: ${item.matchScore}/100 (${escapeHtml(item.grade)}) · Saved ${escapeHtml(item.savedDate)}</div>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn" data-load-saved="${idx}">Load</button>
                <button type="button" class="btn" data-del-saved="${idx}">✕</button>
              </div>
            </div>`,
              )
              .join('')
          : `<p class="helper-note" style="margin:0;">Click <strong>Save Role</strong> on the left to bookmark tailored versions for each application.</p>`
      }
    </div>

    <div class="sub-card" id="sourcesSection">
      <h3>Data Sources, Citations &amp; Integrity Verification</h3>
      <div class="audit-kv-list">
        <div class="audit-kv-row">
          <strong>Active Job Posting Source</strong>
          <div>
            ${escapeHtml(jdProv.label || 'Direct Input')} · <em>${escapeHtml(jdProv.pipeline || 'Manual Paste')}</em>
            ${jdProv.verifiedAt ? ` · ${escapeHtml(formatShortTime(jdProv.verifiedAt))}` : ''}
            ${jdProv.sourceUrl ? `<br/><a class="prov-link" href="${escapeHtml(jdProv.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(jdProv.sourceUrl)} ↗</a>` : ''}
          </div>
        </div>
        <div class="audit-kv-row">
          <strong>Resume Privacy &amp; Honest Matching Guarantee</strong>
          <div>
            Stored privately in your browser / Anna Storage. <strong>Negation-aware matching</strong> ensures skills explicitly denied in your resume receive strictly <strong>0 match credit</strong> in both the UI and exported scorecard. <strong>Fact-preservation guardrails</strong> block any rewrite that introduces skills, numbers, or work experience absent from your source resume.
          </div>
        </div>
        <div class="audit-kv-row">
          <strong>Scoring Methodology &amp; References</strong>
          <div>
            Deterministic Engine v${escapeHtml(state.analysis?.methodology?.engineVersion || '1.0.7')} · Weighted <code>45%</code> Skills / <code>25%</code> Must-Haves / <code>20%</code> Google XYZ Impact (Laszlo Bock, <em>Work Rules!</em>) / <code>10%</code> ATS Structure · Open 65+ skill catalog (<code>src/core/taxonomy.js</code>). Demo presets are labeled synthetic fixtures.
          </div>
        </div>
      </div>
      ${
        allCitations.length
          ? `<div class="source-links">${allCitations
              .map(
                (c, idx) => `
              <a class="source-link" href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">
                <div class="source-link-head">
                  <span class="cite-num">[${idx + 1}]</span>
                  <span class="domain-pill">${escapeHtml(extractDomain(c.url))}</span>
                  <strong style="color:var(--info);">${escapeHtml(c.title || c.url)} ↗</strong>
                </div>
              </a>`,
              )
              .join('')}</div>`
          : ''
      }
    </div>
  `;

  const triggerDownload = (filename, content) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  el('copyResumeExportBtn')?.addEventListener('click', copyCurrentResume);
  el('downloadMdBtn')?.addEventListener('click', () => {
    triggerDownload('tailored-resume.md', exportAtsResume(state.resumeText, 'markdown'));
    showToast('Downloaded tailored-resume.md', 'success');
  });
  el('downloadTxtBtn')?.addEventListener('click', () => {
    triggerDownload('tailored-resume-ats.txt', exportAtsResume(state.resumeText, 'plain'));
    showToast('Downloaded tailored-resume-ats.txt', 'success');
  });
  el('downloadReportBtn')?.addEventListener('click', () => {
    triggerDownload('rolefit-scorecard.md', scorecardMd);
    showToast('Downloaded rolefit-scorecard.md', 'success');
  });
  el('sendChatArtifactBtn')?.addEventListener('click', async () => {
    const sent = await bridge.shareScorecardToChat(
      `RoleFit Match: ${state.analysis.matchScore}/100 (${state.analysis.grade}) for ${state.analysis.job.roleTitle} @ ${state.analysis.job.company}`,
      {
        roleTitle: state.analysis.job.roleTitle,
        company: state.analysis.job.company,
        matchScore: state.analysis.matchScore,
        grade: state.analysis.grade,
        jdSourceUrl: jdProv.sourceUrl || null,
        missingMustHave: state.analysis.keywords.missingMustHave.map((s) => s.label),
        deniedSkills: (state.analysis.keywords.deniedSkills || []).map((s) => s.label),
      },
    );
    if (sent) {
      showToast('Posted RoleFit Scorecard card into your Anna conversation!', 'success');
    } else {
      await navigator.clipboard?.writeText(scorecardMd);
      showToast('Copied Scorecard Markdown to clipboard.', 'info');
    }
  });

  container.querySelectorAll('[data-load-saved]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.savedApplications[Number(btn.dataset.loadSaved)];
      if (!item) return;
      state.activePresetId = null;
      state.roleTitle = item.roleTitle;
      state.companyName = item.companyName;
      state.jdText = item.jdText;
      state.resumeText = item.resumeText;
      state.resumeHistory = [];
      state.dataProvenance.jd = {
        kind: item.sourceUrl ? 'verified_url' : 'user',
        label: item.sourceUrl ? `Saved (${extractDomain(item.sourceUrl)})` : `Saved (${item.companyName})`,
        pipeline: 'Restored from Tracker',
        sourceUrl: item.sourceUrl || '',
        verifiedAt: item.savedDate,
        citations: item.sourceUrl ? [{ title: `${item.roleTitle} @ ${item.companyName}`, url: item.sourceUrl, snippet: '' }] : [],
      };
      syncInputsFromState();
      runDeterministicScoreOnly();
      renderPresetButtons();
      showToast(`Loaded saved role: ${item.roleTitle} @ ${item.companyName}`, 'info');
    });
  });

  container.querySelectorAll('[data-del-saved]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.savedApplications.splice(Number(btn.dataset.delSaved), 1);
      await bridge.saveState(state);
      renderWorkspace();
    });
  });
}

function renderWorkspace() {
  if (!state.analysis) return;

  ['match', 'bullets', 'prep', 'export'].forEach((tabKey) => {
    const btn = el(`tabBtn${tabKey.charAt(0).toUpperCase() + tabKey.slice(1)}`);
    if (btn) btn.classList.toggle('active', state.activeTab === tabKey);
  });

  const body = el('tabBody');
  if (state.activeTab === 'match') renderMatchTab(body);
  else if (state.activeTab === 'bullets') renderBulletsTab(body);
  else if (state.activeTab === 'prep') renderPrepTab(body);
  else renderExportTab(body);
}

function applyIncomingPayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  state.activePresetId = null;
  if (payload.jdText) {
    state.jdText = String(payload.jdText);
    state.dataProvenance.jd = {
      kind: payload.sourceUrl ? 'verified_url' : 'user',
      label: payload.sourceUrl ? `Anna (${extractDomain(payload.sourceUrl)})` : 'From Anna Chat',
      pipeline: 'Anna Entry Payload',
      sourceUrl: payload.sourceUrl || '',
      verifiedAt: new Date().toISOString(),
      citations: payload.sourceUrl ? [{ title: payload.roleTitle || 'Job Posting', url: payload.sourceUrl, snippet: '' }] : [],
    };
  }
  if (payload.resumeText) {
    state.resumeText = String(payload.resumeText);
    state.dataProvenance.resume = {
      kind: 'user',
      label: 'From Anna Chat',
      pipeline: 'Anna Entry Payload',
      verifiedAt: new Date().toISOString(),
    };
  }
  if (payload.roleTitle) state.roleTitle = String(payload.roleTitle);
  if (payload.company || payload.companyName) state.companyName = String(payload.company || payload.companyName);
  syncInputsFromState();
  renderPresetButtons();
  runDeterministicScoreOnly();
  showToast('Synced job & resume from Anna Assistant.', 'success');
}

async function handleExtractJobUrl() {
  const rawUrl = el('jobUrlInput').value.trim();
  if (!rawUrl) {
    showToast('Paste a LinkedIn, Greenhouse, Lever, or career URL first.', 'error');
    return;
  }
  el('fetchUrlBtn').disabled = true;
  const origLabel = el('fetchUrlBtn').textContent;
  el('fetchUrlBtn').textContent = state.lang === 'zh' ? '抓取中…' : 'Fetching…';
  showToast('Extracting job posting…', 'info');

  try {
    const page = await bridge.fetchJobUrl(rawUrl);
    state.activePresetId = null;
    state.jdText = page.content;
    state.roleTitle = page.roleTitle || page.title || '';
    state.companyName = page.company || '';
    state.aiRewrites = [];
    state.executiveSummary = '';
    state.companyIntel = null;
    state.prepKit = null;

    const provLabel = `${page.providerLabel || extractDomain(page.finalUrl || rawUrl)}${page.jobId ? ` #${page.jobId}` : ''}`;
    state.dataProvenance.jd = {
      kind: 'verified_url',
      label: provLabel,
      pipeline: page.pipeline || page.extractionMethod || 'Verified URL Extractor',
      sourceUrl: page.finalUrl || rawUrl,
      verifiedAt: page.verifiedAt || new Date().toISOString(),
      citations:
        Array.isArray(page.citations) && page.citations.length > 0
          ? page.citations
          : [{ title: page.roleTitle || provLabel, url: page.finalUrl || rawUrl, snippet: page.content.slice(0, 200) }],
    };

    state.lastExtractionReceipt = {
      roleTitle: page.roleTitle || page.title || '',
      company: page.company || '',
      location: page.location || '',
      pipeline: page.pipeline || page.extractionMethod || 'RoleFit Extractor',
      charCount: page.content.length,
      finalUrl: page.finalUrl || rawUrl,
      verifiedAt: page.verifiedAt || new Date().toISOString(),
    };

    syncInputsFromState();
    renderPresetButtons();
    runDeterministicScoreOnly();
    await bridge.saveState(state);
    showToast(
      `Extracted "${state.analysis.job.roleTitle}" @ ${state.analysis.job.company} (${page.content.length} chars) · Match: ${state.analysis.matchScore}/100`,
      'success',
    );
  } catch (err) {
    showToast(err.message || 'Could not extract job posting from that URL.', 'error');
  } finally {
    el('fetchUrlBtn').disabled = false;
    el('fetchUrlBtn').textContent = origLabel;
  }
}

async function boot() {
  await bridge.init();

  const runtimePill = el('runtimePill');
  if (bridge.connected) {
    runtimePill.classList.add('connected');
    state.lang = bridge.locale === 'zh' ? 'zh' : 'en';
  }

  bridge.onLocaleChange((lang) => {
    state.lang = lang;
    applyLocaleLabels();
  });

  bridge.onEntryPayload((payload) => applyIncomingPayload(payload));

  const persisted = await bridge.loadState();
  if (persisted) {
    if (persisted.resumeText) state.resumeText = persisted.resumeText;
    if (persisted.jdText) state.jdText = persisted.jdText;
    if (persisted.roleTitle !== undefined) state.roleTitle = persisted.roleTitle;
    if (persisted.companyName !== undefined) state.companyName = persisted.companyName;
    if ('activePresetId' in persisted) state.activePresetId = persisted.activePresetId;
    if (persisted.dataProvenance) state.dataProvenance = persisted.dataProvenance;
    if (Array.isArray(persisted.savedApplications)) state.savedApplications = persisted.savedApplications;
  }

  const initialPayload = bridge.getInitialEntryPayload();
  if (initialPayload) applyIncomingPayload(initialPayload);

  applyLocaleLabels();
  syncInputsFromState();
  runDeterministicScoreOnly();

  el('langToggleBtn').addEventListener('click', () => {
    state.lang = state.lang === 'en' ? 'zh' : 'en';
    applyLocaleLabels();
  });

  el('themeToggleBtn').addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = cur;
  });

  el('sourcesQuickBtn').addEventListener('click', () => {
    state.activeTab = 'export';
    renderWorkspace();
    el('sourcesSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  el('clearWorkspaceBtn').addEventListener('click', () => {
    state.activePresetId = null;
    state.roleTitle = '';
    state.companyName = '';
    state.jdText = '';
    state.lastExtractionReceipt = null;
    state.aiRewrites = [];
    state.executiveSummary = '';
    state.companyIntel = null;
    state.prepKit = null;
    state.dataProvenance.jd = {
      kind: 'user',
      label: 'Awaiting Job Input',
      pipeline: 'Direct Input',
      sourceUrl: '',
      verifiedAt: null,
      citations: [],
    };
    el('jobUrlInput').value = '';
    syncInputsFromState();
    renderPresetButtons();
    runDeterministicScoreOnly();
    showToast('Cleared job fields (kept your resume). Paste a job link or JD to start.', 'info');
  });

  el('runAnalyzeBtn').addEventListener('click', runFullAnalysisAndAiTailor);

  el('saveAppBtn').addEventListener('click', async () => {
    pullStateFromInputs();
    if (!state.analysis) runDeterministicScoreOnly();
    state.savedApplications.unshift({
      roleTitle: state.analysis.job.roleTitle,
      companyName: state.analysis.job.company,
      matchScore: state.analysis.matchScore,
      grade: state.analysis.grade,
      jdText: state.jdText,
      resumeText: state.resumeText,
      sourceUrl: state.dataProvenance?.jd?.sourceUrl || '',
      savedDate: new Date().toISOString().slice(0, 10),
    });
    state.savedApplications = state.savedApplications.slice(0, 25);
    await bridge.saveState(state);
    state.activeTab = 'export';
    renderWorkspace();
    showToast('Saved role snapshot to your tracker!', 'success');
  });

  el('fetchUrlBtn').addEventListener('click', handleExtractJobUrl);
  el('jobUrlInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleExtractJobUrl();
    }
  });

  el('uploadResumeBtn').addEventListener('click', () => el('resumeFileInput').click());
  el('resumeFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    pushResumeSnapshot();
    const text = await file.text();
    state.resumeText = text;
    state.dataProvenance.resume = {
      kind: 'user_file',
      label: file.name,
      pipeline: 'Local File Upload',
      verifiedAt: new Date().toISOString(),
    };
    el('resumeInput').value = text;
    runDeterministicScoreOnly();
    await bridge.saveState(state);
    showToast(`Uploaded ${file.name} (${text.length} chars).`, 'success');
  });

  let debounceTimer = null;
  ['jdInput', 'resumeInput', 'roleTitleInput', 'companyNameInput'].forEach((inputId) => {
    el(inputId).addEventListener('input', () => {
      if (inputId === 'jdInput') {
        state.activePresetId = null;
        if (state.dataProvenance?.jd?.kind === 'demo') {
          state.dataProvenance.jd = {
            kind: 'user',
            label: 'Your JD',
            pipeline: 'Manual Paste',
            sourceUrl: '',
            verifiedAt: new Date().toISOString(),
            citations: [],
          };
        }
        renderPresetButtons();
      }
      if (inputId === 'resumeInput' && state.dataProvenance?.resume?.kind === 'demo') {
        state.dataProvenance.resume = {
          kind: 'user',
          label: 'Your Resume',
          pipeline: 'Manual Paste',
          verifiedAt: new Date().toISOString(),
        };
      }
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        clearToast();
        runDeterministicScoreOnly();
      }, 280);
    });
  });

  [
    ['tabBtnMatch', 'match'],
    ['tabBtnBullets', 'bullets'],
    ['tabBtnPrep', 'prep'],
    ['tabBtnExport', 'export'],
  ].forEach(([btnId, tabKey]) => {
    el(btnId).addEventListener('click', () => {
      state.activeTab = tabKey;
      renderWorkspace();
    });
  });
}

boot();
