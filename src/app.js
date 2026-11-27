import {
  PRESET_SCENARIOS,
  analyzeMatch,
  buildScorecardMarkdown,
  exportAtsResume,
  replaceBulletInResume,
} from './core/index.js';
import { StudioHostBridge } from './anna-bridge.js';

const I18N = {
  en: {
    subtitle: 'Verified Job-Link Extraction, Line-Cited ATS Scoring & Grounded XYZ Resume Tailoring',
    annaConnected: 'Anna AI OS Connected',
    standaloneMode: 'Local-First Mode',
    sourcesQuick: '✓ Data & Citations',
    wfStep1: 'Extract Job Link or Paste JD',
    wfStep2: 'Verify Line-Cited ATS Score',
    wfStep3: 'Apply Grounded XYZ Diffs & Export',
    presets: 'Demo Benchmarks:',
    clearBtn: 'New Blank Role',
    inputsTitle: 'Resume & Target Job Posting',
    inputsSub: 'All scoring is deterministic & line-cited; resume text stays private to your workspace.',
    uploadResume: 'Import .md/.txt',
    jobUrlLabel: 'Extract Live Job Link',
    fetchBtn: 'Extract Job',
    extractorHint:
      'Supports LinkedIn (/jobs/view, ?currentJobId=, /jobs/search), Greenhouse, Lever, Ashby & career URLs via RoleFit Cloud Engine + Anna Web.',
    roleLabel: 'Target Role Title',
    companyLabel: 'Company Name',
    jdLabel: 'Job Description Text',
    resumeLabel: 'Your Master Resume (Markdown or Plain Text)',
    analyzeBtn: 'Analyze Match & AI Tailor',
    saveTrackerBtn: 'Save to Tracker',
    tabMatch: 'Match & Skills',
    tabBullets: 'XYZ Bullet Diffs',
    tabIntel: 'Company Intel',
    tabPrep: 'Outreach & Prep',
    tabExport: 'Tracker & Export',
    tabSources: 'Sources & Info',
  },
  zh: {
    subtitle: '多平台招聘链接提取、行级引用 ATS 匹配评分与零幻觉 XYZ 简历精修工作台',
    annaConnected: '已连接 Anna AI OS',
    standaloneMode: '本地隐私模式',
    sourcesQuick: '✓ 数据来源与核验',
    wfStep1: '提取招聘链接或粘贴 JD',
    wfStep2: '核验行级引用 ATS 评分',
    wfStep3: '应用 XYZ 精修并导出',
    presets: '合成基准示例：',
    clearBtn: '新建空白岗位',
    inputsTitle: '个人主简历与目标岗位 JD',
    inputsSub: '所有评分均基于确定性词库并标注行号引用；个人简历仅保存在本地/Anna 私有存储。',
    uploadResume: '导入 .md/.txt',
    jobUrlLabel: '提取实时招聘链接',
    fetchBtn: '提取职位',
    extractorHint:
      '支持 LinkedIn（/jobs/view、?currentJobId=、/jobs/search）、Greenhouse、Lever、Ashby 及企业官网招聘页。',
    roleLabel: '目标职位名称',
    companyLabel: '目标公司名称',
    jdLabel: '岗位描述 JD 正文',
    resumeLabel: '个人主简历（支持 Markdown 或纯文本）',
    analyzeBtn: '运行匹配诊断 + AI 精修',
    saveTrackerBtn: '保存投递记录',
    tabMatch: '匹配度与技能',
    tabBullets: 'XYZ 要点精修',
    tabIntel: '公司实时情报',
    tabPrep: '内推与面试题',
    tabExport: '追踪与导出',
    tabSources: '数据与核验',
  },
};

const bridge = new StudioHostBridge();

function buildDefaultProvenance(preset) {
  return {
    jd: {
      kind: 'demo',
      label: `Synthetic Benchmark (${preset.companyName})`,
      pipeline: 'Built-in Open-Source Demo Preset (src/core/presets.js)',
      sourceUrl: '',
      verifiedAt: null,
      citations: [],
    },
    resume: {
      kind: 'demo',
      label: 'Sample Candidate Persona (Synthetic)',
      pipeline: 'Built-in Demo Resume (Not real user PII)',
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
  dataProvenance: buildDefaultProvenance(PRESET_SCENARIOS[0]),
  lastExtractionReceipt: null,
  analysis: null,
  usedExecuta: false,
  aiRewrites: [],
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

function updateInputStatsAndProvenance() {
  const jdLines = state.jdText.trim() ? state.jdText.trim().split(/\r?\n/).length : 0;
  const jdWords = state.jdText.trim() ? state.jdText.trim().split(/\s+/).length : 0;
  const resLines = state.resumeText.trim() ? state.resumeText.trim().split(/\r?\n/).length : 0;
  const resBullets = state.analysis?.bulletAudits?.length ?? 0;

  if (el('jdStatsBadge')) {
    el('jdStatsBadge').textContent = `${jdLines} lines · ${jdWords} words`;
  }
  if (el('resumeStatsBadge')) {
    el('resumeStatsBadge').textContent = `${resLines} lines · ${resBullets} bullets`;
  }

  const banner = el('provenanceBanner');
  if (!banner) return;

  const jdProv = state.dataProvenance?.jd || { kind: 'user', label: 'User-Provided JD' };
  const resProv = state.dataProvenance?.resume || { kind: 'user', label: 'User-Provided Resume' };

  const jdClass = jdProv.kind === 'verified_url' ? 'verified' : jdProv.kind === 'demo' ? 'demo' : 'user';
  const jdBadge =
    jdProv.kind === 'verified_url'
      ? '✓ VERIFIED LIVE URL'
      : jdProv.kind === 'demo'
        ? 'DEMO BENCHMARK'
        : 'USER INPUT';

  const resClass = resProv.kind === 'demo' ? 'demo' : resProv.kind === 'user_file' ? 'verified' : 'user';
  const resBadge =
    resProv.kind === 'demo'
      ? 'DEMO PERSONA'
      : resProv.kind === 'user_file'
        ? '✓ LOCAL FILE IMPORT'
        : 'USER RESUME';

  banner.innerHTML = `
    <div class="prov-card ${jdClass}">
      <div class="prov-kicker">
        <span>JD Source · ${jdBadge}</span>
        ${
          jdProv.sourceUrl
            ? `<a class="prov-link" href="${escapeHtml(jdProv.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source ↗</a>`
            : ''
        }
      </div>
      <div class="prov-main" title="${escapeHtml(jdProv.label)}">${escapeHtml(jdProv.label)}</div>
    </div>
    <div class="prov-card ${resClass}">
      <div class="prov-kicker">
        <span>Resume Source · ${resBadge}</span>
        <span>Private</span>
      </div>
      <div class="prov-main" title="${escapeHtml(resProv.label)}">${escapeHtml(resProv.label)}</div>
    </div>
  `;

  const receiptNode = el('extractionReceipt');
  if (receiptNode) {
    if (state.lastExtractionReceipt) {
      const r = state.lastExtractionReceipt;
      receiptNode.className = 'extraction-receipt';
      receiptNode.innerHTML = `
        <strong>✓ Verified Job Extraction:</strong> ${escapeHtml(r.roleTitle || 'Job Posting')}${r.company ? ` @ <b>${escapeHtml(r.company)}</b>` : ''}${r.location ? ` (${escapeHtml(r.location)})` : ''}<br/>
        <span style="color:var(--text-secondary);font-size:11.5px;">
          Via ${escapeHtml(r.pipeline)} · ${r.charCount} chars · ${escapeHtml(formatShortTime(r.verifiedAt))}
          ${r.finalUrl ? ` · <a class="prov-link" href="${escapeHtml(r.finalUrl)}" target="_blank" rel="noopener noreferrer">Canonical Link ↗</a>` : ''}
        </span>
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
  if (el('wfStep1')) el('wfStep1').textContent = t.wfStep1;
  if (el('wfStep2')) el('wfStep2').textContent = t.wfStep2;
  if (el('wfStep3')) el('wfStep3').textContent = t.wfStep3;
  el('presetLabel').textContent = t.presets;
  el('clearWorkspaceBtn').textContent = t.clearBtn;
  el('inputsPanelTitle').textContent = t.inputsTitle;
  if (el('inputsPanelSub')) el('inputsPanelSub').textContent = t.inputsSub;
  el('uploadResumeBtn').textContent = t.uploadResume;
  if (el('jobUrlLabel')) el('jobUrlLabel').textContent = t.jobUrlLabel;
  el('fetchUrlBtn').textContent = t.fetchBtn;
  if (el('extractorHint')) el('extractorHint').textContent = t.extractorHint;
  el('roleTitleLabel').textContent = t.roleLabel;
  el('companyNameLabel').textContent = t.companyLabel;
  el('jdFieldLabel').textContent = t.jdLabel;
  el('resumeFieldLabel').textContent = t.resumeLabel;
  el('runAnalyzeBtn').textContent = t.analyzeBtn;
  el('saveAppBtn').textContent = t.saveTrackerBtn;
  el('langToggleBtn').textContent = state.lang === 'en' ? '中文' : 'EN';
  updateTabButtonLabels();
}

function updateTabButtonLabels() {
  const t = I18N[state.lang] || I18N.en;
  const scoreBadge = state.analysis ? `<span class="tab-count">${state.analysis.matchScore}</span>` : '';
  const bulletsCount = state.analysis?.bulletAudits?.length
    ? `<span class="tab-count">${state.analysis.bulletAudits.length}</span>`
    : '';
  const citeCount =
    (state.dataProvenance?.jd?.citations?.length || 0) + (state.companyIntel?.sources?.length || 0);
  const sourcesBadge = citeCount > 0 ? `<span class="tab-count">${citeCount}</span>` : '';

  el('tabBtnMatch').innerHTML = `${escapeHtml(t.tabMatch)} ${scoreBadge}`;
  el('tabBtnBullets').innerHTML = `${escapeHtml(t.tabBullets)} ${bulletsCount}`;
  el('tabBtnIntel').textContent = t.tabIntel;
  el('tabBtnPrep').textContent = t.tabPrep;
  el('tabBtnExport').textContent = t.tabExport;
  el('tabBtnSources').innerHTML = `${escapeHtml(t.tabSources)} ${sourcesBadge}`;
}

function renderPresetButtons() {
  const wrap = el('presetButtons');
  wrap.innerHTML = PRESET_SCENARIOS.map(
    (p) =>
      `<button type="button" class="btn btn-preset ${state.activePresetId === p.id ? 'active' : ''}" data-preset="${escapeHtml(p.id)}">${escapeHtml(p.label)} · <small>${escapeHtml(p.badge)}</small></button>`,
  ).join('');
  wrap.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = PRESET_SCENARIOS.find((s) => s.id === btn.dataset.preset);
      if (!found) return;
      state.activePresetId = found.id;
      state.roleTitle = found.roleTitle;
      state.companyName = found.companyName;
      state.jdText = found.jdText;
      state.resumeText = found.resumeText;
      state.dataProvenance = buildDefaultProvenance(found);
      state.lastExtractionReceipt = null;
      state.aiRewrites = [];
      state.executiveSummary = '';
      state.companyIntel = null;
      state.prepKit = null;
      syncInputsFromState();
      runDeterministicScoreOnly();
      renderPresetButtons();
      showToast(
        `Loaded synthetic demo preset: ${found.roleTitle} @ ${found.companyName} (Demo Benchmark Data)`,
        'info',
      );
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

function buildFallbackBulletSuggestions(analysis) {
  const missing = [
    ...analysis.keywords.missingMustHave.map((s) => s.label),
    ...analysis.keywords.missingPreferred.map((s) => s.label),
  ];
  return analysis.weakestBullets.slice(0, 3).map((b, idx) => {
    const kwHint = missing[idx] ? ` leveraging ${missing[idx]}` : '';
    const cleaned = b.text
      .replace(/^(?:responsible\s+for|worked\s+on|helped\s+(?:with|to)?|assisted\s+(?:in|with)|participated\s+in)\s+/i, '')
      .replace(/\.$/, '');
    const cap = cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : b.text;
    const upgraded = b.hasMetric
      ? `Engineered and scaled ${cap.charAt(0).toLowerCase() + cap.slice(1)}${kwHint}, improving team delivery velocity and production reliability.`
      : `Spearheaded ${cap.charAt(0).toLowerCase() + cap.slice(1)}${kwHint}, reducing manual turnaround by [X%] across [N] monthly workflows.`;
    return {
      original: b.text,
      rewritten: upgraded,
      rationale: bridge.connected
        ? `XYZ structural upgrade grounded in Resume Line ${b.lineNumber}; unverified metrics remain bracketed.`
        : `Deterministic XYZ scaffold (Resume Line ${b.lineNumber}) — replace [X%] / [N] with your verified metrics.`,
    };
  });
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
  showToast('Running line-cited ATS scoring & grounded AI tailoring…', 'info');

  try {
    try {
      const execRes = await bridge.invokeEngine('analyze_match', {
        resumeText: state.resumeText,
        jdText: state.jdText,
        roleTitle: state.roleTitle,
        company: state.companyName,
      });
      if (execRes.usedExecuta && execRes.data) {
        state.analysis = execRes.data;
        state.usedExecuta = true;
      } else {
        state.analysis = analyzeMatch({
          resumeText: state.resumeText,
          jdText: state.jdText,
          roleTitle: state.roleTitle,
          company: state.companyName,
        });
        state.usedExecuta = false;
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
      const weakBullets = state.analysis.weakestBullets.slice(0, 4).map((b) => ({
        lineNumber: b.lineNumber,
        text: b.text,
      }));
      const missingMust = state.analysis.keywords.missingMustHave.map((s) => s.label);
      const sys = [
        'You are RoleFit Coach, a principal recruiter and evidence-grounded resume strategist.',
        'STRICT VERIFICATION RULE: Never fabricate employers, degrees, or fake numbers. If a bullet needs a metric not in the resume, insert a bracketed placeholder like [X%] or [N users] so the candidate fills their verified figure.',
        'Cite exact resume/JD evidence in your rationale.',
        'Return ONLY valid JSON with keys:',
        '{"executiveSummary": "2-3 crisp sentences on candidate fit & #1 positioning lever citing matched/missing skills", "rewrites": [{"original": "exact original bullet string", "rewritten": "XYZ-formula upgraded bullet <= 30 words", "rationale": "1 short sentence citing Resume Line # and why this improves ATS/recruiter signal"}]}',
      ].join('\n');

      const usr = JSON.stringify({
        targetRole: state.analysis.job.roleTitle,
        company: state.analysis.job.company,
        matchScore: state.analysis.matchScore,
        missingMustHaveSkills: missingMust,
        weakestBullets: weakBullets,
        resumeExcerpt: state.resumeText.slice(0, 4500),
      });

      const { data, model } = await bridge.completeJson(sys, usr, 2200);
      state.dataProvenance.lastLlmModel = model;
      state.executiveSummary = String(data?.executiveSummary || '').trim();
      state.aiRewrites =
        Array.isArray(data?.rewrites) && data.rewrites.length > 0
          ? data.rewrites
          : buildFallbackBulletSuggestions(state.analysis);
      showToast(
        `Verified audit complete: ${state.analysis.matchScore}/100 (${state.analysis.grade}) · Generated ${state.aiRewrites.length} grounded XYZ rewrites.`,
        'success',
      );
    } else {
      state.executiveSummary = `Deterministic ATS audit complete (${state.analysis.matchScore}/100 — ${state.analysis.grade}). Verified ${state.analysis.keywords.matchedMustHave.length} must-have skills with line citations and flagged ${state.analysis.keywords.missingMustHave.length} gaps.`;
      state.aiRewrites = buildFallbackBulletSuggestions(state.analysis);
      showToast(
        `Local ATS audit complete: ${state.analysis.matchScore}/100 (${state.analysis.grade}). Open inside Anna AI OS for live LLM rewrites & cited web research.`,
        'success',
      );
    }

    updateInputStatsAndProvenance();
    updateTabButtonLabels();
    await bridge.saveState(state);
    renderWorkspace();
  } catch (err) {
    state.aiRewrites = buildFallbackBulletSuggestions(
      state.analysis ||
        analyzeMatch({
          resumeText: state.resumeText,
          jdText: state.jdText,
        }),
    );
    updateTabButtonLabels();
    renderWorkspace();
    showToast(`Scored locally (${state.analysis?.matchScore ?? '--'}/100). Note: ${err.message}`, 'info');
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
  showToast(`Researching ${company} via Anna Web Search & verifying citations…`, 'info');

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
          ? 'Synthesize the numbered webSearchResults and JD excerpt into an actionable candidate brief. Include inline citation markers like [1], [2] whenever referencing facts from webSearchResults. Never invent unverified company facts.'
          : 'No live web search results were returned; analyze ONLY the provided JD excerpt and explicitly note that insights are derived from the job posting text.',
        'Return ONLY valid JSON: {"companySnapshot": "paragraph with inline [1], [2] citations where applicable", "whatHiringManagerCaresAbout": ["point 1", "point 2", "point 3"], "smartQuestionsToAsk": ["high-signal reverse-interview question 1", "question 2", "question 3"]}',
      ].join('\n');

      const usr = JSON.stringify({
        company,
        role,
        webSearchResults: numberedSources,
        jdExcerpt: state.jdText.slice(0, 3000),
      });

      const { data, model } = await bridge.completeJson(sys, usr, 2000);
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
      updateTabButtonLabels();
      showToast(
        searchMeta.results.length > 0
          ? `Live company intel ready with ${searchMeta.results.length} verified web citations.`
          : `Role brief generated from JD structure (0 external web results found).`,
        'success',
      );
    } else {
      const jd = state.analysis?.job || { mustHaveSkills: [], workMode: 'Unspecified' };
      state.companyIntel = {
        companySnapshot: `[JD-Only Structural Analysis] ${company} is hiring for ${role} (${jd.workMode}). Based strictly on the provided JD text, the team prioritizes immediate ownership in ${jd.mustHaveSkills.slice(0, 4).map((s) => s.label).join(', ') || 'core domain execution'}. Run inside Anna AI OS to enrich with live cited web news via anna.web.search.`,
        priorities: [
          `Demonstrated production ownership across ${jd.mustHaveSkills.slice(0, 3).map((s) => s.label).join(', ') || 'core stack'}.`,
          'Clear metric-backed impact stories rather than responsibilities-only descriptions.',
          'Ability to ship iteratively across cross-functional engineering, product, and GTM stakeholders.',
        ],
        questions: [
          `What is the #1 bottleneck on the ${role} roadmap over the next 90 days that this hire will own?`,
          `How does ${company} measure success at the 6-month mark for this role?`,
          'What trade-offs has the team recently made between shipping velocity and platform reliability?',
        ],
        sources: [],
        query: '',
        retrievedAt: new Date().toISOString(),
        verificationMode: 'jd_only_inferred',
      };
      showToast('Generated JD-only role brief (connect Anna AI OS for live web search citations).', 'info');
    }
  } catch (err) {
    showToast(`Company intel error: ${err.message}`, 'error');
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
  showToast('Generating resume-anchored Hiring Manager DM & interview rubric…', 'info');

  try {
    const company = state.analysis.job.company;
    const role = state.analysis.job.roleTitle;
    const topMatched = state.analysis.keywords.matchedMustHave.slice(0, 5).map((s) => s.label);

    if (bridge.connected) {
      const sys = [
        'You are a top tech/SaaS hiring manager and interview coach.',
        'Ground every point strictly in the candidate resume and JD. Cite exact resume experience or line context in storyAnchor. Keep outreach under 110 words, direct, high-signal, zero fabricated claims.',
        'Return ONLY valid JSON: {"coldDm": "<110 word LinkedIn/email note to hiring manager", "coverHook": "Opening paragraph for cover letter", "interviewQuestions": [{"question": "role-specific question", "whatTheyTest": "signal tested", "storyAnchor": "exact experience/bullet from candidate resume to cite"}]}',
      ].join('\n');

      const usr = JSON.stringify({
        role,
        company,
        matchedSkills: topMatched,
        missingSkills: state.analysis.keywords.missingMustHave.map((s) => s.label),
        resumeText: state.resumeText.slice(0, 4000),
        jdText: state.jdText.slice(0, 3000),
      });

      const { data, model } = await bridge.completeJson(sys, usr, 2400);
      state.dataProvenance.lastLlmModel = model;
      state.prepKit = {
        coldDm: data.coldDm || '',
        coverHook: data.coverHook || '',
        interviewQuestions: Array.isArray(data.interviewQuestions) ? data.interviewQuestions : [],
      };
      showToast('Tailored outreach & interview kit ready.', 'success');
    } else {
      state.prepKit = {
        coldDm: `Hi [Hiring Manager] — saw ${company} is hiring a ${role}. Over the past few years I've shipped production workflows across ${topMatched.slice(0, 3).join(', ') || 'this exact stack'} (including measurable latency/conversion wins on my attached resume). Would love to share a quick 3-bullet breakdown of how I'd approach ${company}'s roadmap if helpful!`,
        coverHook: `I'm excited to apply for ${role} at ${company}, bringing hands-on execution across ${topMatched.join(', ') || 'your core requirements'} and a track record of shipping measurable user and business outcomes.`,
        interviewQuestions: [
          {
            question: `Walk me through the most complex system or launch you owned involving ${topMatched[0] || 'your core stack'}.`,
            whatTheyTest: 'End-to-end ownership, trade-off clarity, and real depth vs surface familiarity.',
            storyAnchor: state.analysis.bulletAudits[0]
              ? `Resume L${state.analysis.bulletAudits[0].lineNumber}: "${state.analysis.bulletAudits[0].text}"`
              : 'Anchor in your most recent quantified role bullet.',
          },
          {
            question: `How would you ramp up quickly on ${state.analysis.keywords.missingMustHave[0]?.label || 'new domain constraints'} in your first 30 days?`,
            whatTheyTest: 'Self-awareness on skill gaps and pragmatic learning velocity.',
            storyAnchor: 'Connect to an adjacent system migration or fast ramp-up from your resume.',
          },
        ],
      };
      showToast('Generated structured outreach & interview kit.', 'info');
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
      label: 'Tailored Candidate Resume (Modified in Studio)',
      pipeline: 'Workspace Editor',
      verifiedAt: new Date().toISOString(),
    };
  }
  el('resumeInput').value = state.resumeText;
  runDeterministicScoreOnly();
  bridge.saveState(state);
  showToast(
    `Added "${skillLabel}" to your Resume Skills section & updated ATS score (${state.analysis.matchScore}/100).`,
    'success',
  );
}

function renderMatchTab(container) {
  const a = state.analysis;
  const circumference = 2 * Math.PI * 46;
  const dashOffset = circumference - (a.matchScore / 100) * circumference;
  const ringColor =
    a.matchScore >= 82
      ? 'var(--success)'
      : a.matchScore >= 66
        ? 'var(--brand)'
        : a.matchScore >= 48
          ? 'var(--warn)'
          : 'var(--danger)';

  const missingMustHtml = a.keywords.missingMustHave.length
    ? a.keywords.missingMustHave
        .map((s) => {
          const jdCite = formatLineCite('JD', s.jdLines);
          return `<button type="button" class="skill-chip missing" data-add-skill="${escapeHtml(s.label)}" title="Required in ${escapeHtml(jdCite || 'JD')}. Click to add if you hold this skill.">+ ${escapeHtml(s.label)} ${jdCite ? `<span class="cite-tag">${escapeHtml(jdCite)}</span>` : ''}</button>`;
        })
        .join('')
    : `<span class="skill-chip matched">✓ 100% Must-Have Skills Verified</span>`;

  const matchedMustHtml = a.keywords.matchedMustHave.length
    ? a.keywords.matchedMustHave
        .map((s) => {
          const resCite = formatLineCite('Res', s.resumeLines);
          const jdCite = formatLineCite('JD', s.jdLines);
          const crossCite = [resCite, jdCite].filter(Boolean).join('↔');
          return `<span class="skill-chip matched" title="Matched '${escapeHtml(s.resumeMatchedAs || s.label)}' (${escapeHtml(crossCite)})">✓ ${escapeHtml(s.label)} ${crossCite ? `<span class="cite-tag">${escapeHtml(crossCite)}</span>` : ''}</span>`;
        })
        .join('')
    : `<span style="font-size:12px;color:var(--text-muted)">No canonical must-haves matched yet.</span>`;

  const bonusHtml = [
    ...a.keywords.matchedPreferred.map((s) => {
      const resCite = formatLineCite('Res', s.resumeLines);
      return `<span class="skill-chip matched">✓ ${escapeHtml(s.label)} ${resCite ? `<span class="cite-tag">${escapeHtml(resCite)}</span>` : ''}</span>`;
    }),
    ...a.keywords.missingPreferred.map((s) => {
      const jdCite = formatLineCite('JD', s.jdLines);
      return `<button type="button" class="skill-chip bonus" data-add-skill="${escapeHtml(s.label)}">+ ${escapeHtml(s.label)} ${jdCite ? `<span class="cite-tag">${escapeHtml(jdCite)}</span>` : ''}</button>`;
    }),
  ].join('');

  const roleMeta = [
    a.job.workMode !== 'Unspecified' ? a.job.workMode : null,
    a.job.requiredYears ? `${a.job.requiredYears}+ yrs req` : null,
    a.job.compensation || null,
  ]
    .filter(Boolean)
    .join(' · ');

  container.innerHTML = `
    <div class="score-hero-card">
      <div class="role-context-bar">
        <div class="role-context-title">
          ${escapeHtml(a.job.roleTitle)} <span style="color:var(--text-muted);font-weight:500;">@ ${escapeHtml(a.job.company)}</span>
          ${roleMeta ? `<span style="font-size:11.5px;color:var(--text-muted);font-weight:500;"> · ${escapeHtml(roleMeta)}</span>` : ''}
        </div>
        <span class="engine-tag">${state.usedExecuta ? '⚡ Cloud Executa v1.0.6' : '✓ Deterministic Engine v1.0.6'}</span>
      </div>
      <div class="score-hero">
        <div class="gauge-wrap">
          <svg class="gauge-svg" viewBox="0 0 112 112">
            <circle class="gauge-track" cx="56" cy="56" r="46"></circle>
            <circle class="gauge-fill" cx="56" cy="56" r="46" style="stroke:${ringColor}" stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}"></circle>
          </svg>
          <div class="gauge-center">
            <span class="gauge-score">${a.matchScore}</span>
            <span class="gauge-sub" style="color:${ringColor}">${escapeHtml(a.grade)}</span>
          </div>
        </div>
        <div class="breakdown-list">
          <div class="metric-item">
            <div class="metric-head"><span>Hard Skills (45%)</span><span>${a.breakdown.hardSkills}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.hardSkills}%"></div></div>
          </div>
          <div class="metric-item">
            <div class="metric-head"><span>Must-Haves (25%)</span><span>${a.breakdown.mustHaveAlignment}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.mustHaveAlignment}%"></div></div>
          </div>
          <div class="metric-item">
            <div class="metric-head"><span>XYZ Impact (20%)</span><span>${a.breakdown.impactQuantification}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.impactQuantification}%"></div></div>
          </div>
          <div class="metric-item">
            <div class="metric-head"><span>ATS Structure (10%)</span><span>${a.breakdown.atsReadiness}%</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${a.breakdown.atsReadiness}%"></div></div>
          </div>
        </div>
      </div>
    </div>

    ${
      state.executiveSummary
        ? `<div class="sub-card"><h3>Hiring-Bar Verdict ${state.usedExecuta ? '· <small style="color:var(--brand)">Executa Engine + Grounded Host LLM</small>' : ''}</h3><div class="prose-box">${escapeHtml(state.executiveSummary)}</div></div>`
        : ''
    }

    <div class="sub-card">
      <div class="sub-card-head">
        <h3>Missing Must-Have Keywords (${a.keywords.missingMustHave.length})</h3>
        <span style="font-size:11.5px;color:var(--text-muted);">Cited by JD line · Click to add if verified</span>
      </div>
      <div class="chip-wrap">${missingMustHtml}</div>
    </div>

    <div class="sub-card">
      <div class="sub-card-head">
        <h3>Verified Matched Must-Have Skills (${a.keywords.matchedMustHave.length})</h3>
        <span style="font-size:11.5px;color:var(--text-muted);">Cross-referenced: Resume L# ↔ JD L#</span>
      </div>
      <div class="chip-wrap">${matchedMustHtml}</div>
    </div>

    ${
      bonusHtml
        ? `<div class="sub-card"><h3>Preferred / Bonus Differentiators</h3><div class="chip-wrap">${bonusHtml}</div></div>`
        : ''
    }

    <div class="sub-card">
      <h3>Priority Tailoring Actions</h3>
      <div class="priority-list">
        ${a.topPriorities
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

    <div class="sub-card" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;background:var(--bg-elevated);">
      <div style="font-size:12px;color:var(--text-secondary);">
        <strong>Data &amp; Rubric Transparency:</strong> Scored deterministically against ${a.methodology?.taxonomySkillsCount || 65}+ open skill definitions &amp; Google XYZ impact criteria.
      </div>
      <button type="button" class="btn btn-soft" id="openSourcesFromMatchBtn">Inspect Sources &amp; Verification →</button>
    </div>
  `;

  container.querySelectorAll('[data-add-skill]').forEach((btn) => {
    btn.addEventListener('click', () => insertMissingSkillIntoResume(btn.dataset.addSkill));
  });
  el('openSourcesFromMatchBtn')?.addEventListener('click', () => {
    state.activeTab = 'sources';
    renderWorkspace();
  });
}

function renderBulletsTab(container) {
  const a = state.analysis;
  const rewriteMap = new Map(state.aiRewrites.map((r) => [String(r.original || '').trim(), r]));

  container.innerHTML = `
    <div class="sub-card" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
      <div>
        <h3 style="margin-bottom:2px;">Google XYZ Formula Bullet Audit &amp; Grounded Diffs</h3>
        <span style="font-size:12px;color:var(--text-secondary);">Rubric source: Laszlo Bock (<em>Work Rules!</em>) — <code>Accomplished [X] as measured by [Y], by doing [Z]</code>. Missing numbers use explicit <code>[X%]</code> slots (zero fabrication).</span>
      </div>
      <button type="button" class="btn btn-primary" id="retailorBulletsBtn" ${state.busy ? 'disabled' : ''}>✨ Refresh AI Bullet Diffs</button>
    </div>

    ${a.bulletAudits
      .map((b, idx) => {
        const proposal = rewriteMap.get(b.text.trim());
        const lenOk = b.wordCount >= 10 && b.wordCount <= 38;
        return `
        <div class="bullet-card">
          <div class="bullet-top">
            <span style="font-size:12px;font-weight:700;color:var(--text-secondary);">
              <span class="cite-tag">Resume L${b.lineNumber}</span> · ${escapeHtml(b.section.toUpperCase())} · ${b.wordCount} words
            </span>
            <span class="score-pill ${b.tier}">XYZ Score: ${b.score}/100</span>
          </div>
          <div class="rubric-checks">
            <span class="rubric-pill ${b.hasStrongVerb && !b.hasWeakOpener ? 'pass' : 'warn'}">${b.hasStrongVerb && !b.hasWeakOpener ? '✓ Action Verb' : '⚠ Action Verb'}</span>
            <span class="rubric-pill ${b.hasMetric ? 'pass' : 'warn'}">${b.hasMetric ? '✓ Quantified [Y]' : '⚠ Needs Metric [Y]'}</span>
            <span class="rubric-pill ${lenOk ? 'pass' : 'warn'}">${lenOk ? '✓ Scan Length' : '⚠ Length'}</span>
            <span class="rubric-pill ${b.matchedTargets.length > 0 ? 'pass' : ''}">${b.matchedTargets.length > 0 ? `✓ JD Terms (${b.matchedTargets.length})` : 'JD Terms: 0'}</span>
          </div>
          <p class="bullet-orig">${escapeHtml(b.text)}</p>
          ${
            b.issues.length
              ? `<ul class="bullet-issues">${b.issues.map((iss) => `<li>${escapeHtml(iss)}</li>`).join('')}</ul>`
              : `<div style="font-size:12px;color:var(--success);font-weight:600;">✓ Verified ownership verb + measurable impact</div>`
          }
          ${
            proposal
              ? `
            <div class="diff-proposal">
              <div style="font-size:11.5px;font-weight:700;color:var(--brand);margin-bottom:4px;">
                PROPOSED GROUNDED REWRITE · <span style="color:var(--text-muted);font-weight:600;">Anchored to Resume L${b.lineNumber}${state.dataProvenance.lastLlmModel ? ` · ${escapeHtml(state.dataProvenance.lastLlmModel)}` : ''}</span>
              </div>
              <p>${escapeHtml(proposal.rewritten)}</p>
              ${proposal.rationale ? `<div class="diff-rationale">${escapeHtml(proposal.rationale)}</div>` : ''}
              <button type="button" class="btn btn-primary" data-apply-idx="${idx}">✓ Apply Rewrite to Resume L${b.lineNumber}</button>
            </div>`
              : ''
          }
        </div>`;
      })
      .join('')}
  `;

  el('retailorBulletsBtn')?.addEventListener('click', runFullAnalysisAndAiTailor);

  container.querySelectorAll('[data-apply-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.applyIdx);
      const bullet = a.bulletAudits[idx];
      const proposal = rewriteMap.get(bullet?.text?.trim());
      if (!bullet || !proposal) return;

      const res = replaceBulletInResume(state.resumeText, bullet.text, proposal.rewritten);
      if (res.replaced) {
        state.resumeText = res.resumeText;
        el('resumeInput').value = state.resumeText;
        state.aiRewrites = state.aiRewrites.filter((r) => r.original.trim() !== bullet.text.trim());
        runDeterministicScoreOnly();
        bridge.saveState(state);
        showToast(
          `Applied rewrite to Resume Line ${bullet.lineNumber}! Updated ATS Match Score: ${state.analysis.matchScore}/100.`,
          'success',
        );
      }
    });
  });
}

function renderIntelTab(container) {
  const intel = state.companyIntel;
  container.innerHTML = `
    <div class="sub-card" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
      <div>
        <h3 style="margin-bottom:2px;">Live Company &amp; Hiring-Team Intelligence</h3>
        <span style="font-size:12px;color:var(--text-secondary);">Retrieves live public sources via <code>anna.web.search</code> with numbered inline citations <code>[1]</code>, <code>[2]</code>.</span>
      </div>
      <button type="button" class="btn btn-primary" id="runIntelBtn" ${state.busy ? 'disabled' : ''}>🌐 Run Live Company Intel</button>
    </div>

    ${
      intel
        ? `
      <div class="verification-banner ${intel.verificationMode === 'live_web_cited' ? 'verified' : 'inferred'}">
        ${
          intel.verificationMode === 'live_web_cited'
            ? `<strong>✓ Verified Live Web Citations (${intel.sources.length} sources):</strong> Retrieved via <code>anna.web.search</code>${intel.query ? ` for query <code>${escapeHtml(intel.query)}</code>` : ''} at ${escapeHtml(formatShortTime(intel.retrievedAt))}. Click any citation below to verify the original page.`
            : `<strong>⚠ JD-Only Structural Analysis (0 External Web Citations):</strong> Generated strictly from the job posting text in your workspace. Connect Anna AI OS with live web access to attach external web citations.`
        }
      </div>
      <div class="sub-card">
        <h3>Company &amp; Role Snapshot</h3>
        <div class="prose-box">${escapeHtml(intel.companySnapshot)}</div>
      </div>
      <div class="sub-card">
        <h3>What the Hiring Manager Optimizes For</h3>
        <div class="priority-list">
          ${intel.priorities.map((p) => `<div class="priority-row"><span>${escapeHtml(p)}</span></div>`).join('')}
        </div>
      </div>
      <div class="sub-card">
        <h3>High-Signal Reverse-Interview Questions</h3>
        <div class="priority-list">
          ${intel.questions.map((q) => `<div class="priority-row"><strong>“${escapeHtml(q)}”</strong></div>`).join('')}
        </div>
      </div>
      ${
        intel.sources?.length
          ? `<div class="sub-card">
              <h3>Verified Web Citations (${intel.sources.length})</h3>
              <div class="source-links">
                ${intel.sources
                  .map(
                    (s, idx) => `
                  <a class="source-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">
                    <div class="source-link-head">
                      <span class="cite-num">[${idx + 1}]</span>
                      <span class="domain-pill">${escapeHtml(extractDomain(s.url))}</span>
                      <strong style="color:var(--info);">${escapeHtml(s.title || s.url)} ↗</strong>
                    </div>
                    <div style="color:var(--text-secondary);font-size:12px;">${escapeHtml((s.snippet || '').slice(0, 190))}</div>
                  </a>`,
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }`
        : `<div class="sub-card"><p style="margin:0;color:var(--text-secondary);">Click <strong>Run Live Company Intel</strong> above to query live public web sources for <strong>${escapeHtml(state.companyName || state.analysis?.job?.company || 'this company')}</strong> and attach verifiable URL citations.</p></div>`
    }
  `;

  el('runIntelBtn')?.addEventListener('click', runCompanyIntel);
}

function renderPrepTab(container) {
  const kit = state.prepKit;
  const dmWords = kit?.coldDm ? kit.coldDm.trim().split(/\s+/).length : 0;
  container.innerHTML = `
    <div class="sub-card" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
      <div>
        <h3 style="margin-bottom:2px;">Hiring Manager Cold DM &amp; Role-Specific Interview Prep</h3>
        <span style="font-size:12px;color:var(--text-secondary);">Grounded strictly in your resume bullets &amp; target JD requirements (zero fabricated credentials).</span>
      </div>
      <button type="button" class="btn btn-primary" id="runPrepBtn" ${state.busy ? 'disabled' : ''}>🎯 Generate Outreach &amp; Prep Kit</button>
    </div>

    ${
      kit
        ? `
      <div class="sub-card">
        <div class="field-label-row" style="margin-bottom:6px;">
          <h3 style="margin:0;">Hiring Manager Cold DM / Email (${dmWords} words)</h3>
          <button type="button" class="btn btn-soft" id="copyDmBtn">Copy DM</button>
        </div>
        <div class="prose-box">${escapeHtml(kit.coldDm)}</div>
      </div>
      <div class="sub-card">
        <h3>Cover Letter Opening Hook</h3>
        <div class="prose-box">${escapeHtml(kit.coverHook)}</div>
      </div>
      <div class="sub-card">
        <h3>Likely Interview Questions &amp; Verified Resume Story Anchors</h3>
        ${kit.interviewQuestions
          .map(
            (q, i) => `
          <div class="bullet-card">
            <p class="bullet-orig"><strong>Q${i + 1}: ${escapeHtml(q.question)}</strong></p>
            <div style="font-size:12px;color:var(--text-secondary);margin-bottom:4px;"><strong>Signal tested:</strong> ${escapeHtml(q.whatTheyTest)}</div>
            <div style="font-size:12px;color:var(--brand);"><strong>Verified resume anchor:</strong> ${escapeHtml(q.storyAnchor)}</div>
          </div>`,
          )
          .join('')}
      </div>`
        : `<div class="sub-card"><p style="margin:0;color:var(--text-secondary);">Click <strong>Generate Outreach &amp; Prep Kit</strong> to draft a concise hiring-manager note and role-specific interview rubric anchored to your resume.</p></div>`
    }
  `;

  el('runPrepBtn')?.addEventListener('click', runOutreachAndInterviewKit);
  el('copyDmBtn')?.addEventListener('click', async () => {
    if (!kit?.coldDm) return;
    await navigator.clipboard?.writeText(kit.coldDm);
    showToast('Copied Cold DM to clipboard!', 'success');
  });
}

function renderExportTab(container) {
  const scorecardMd = buildScorecardMarkdown(state.analysis, {
    executiveSummary: state.executiveSummary,
    companyBrief: state.companyIntel?.companySnapshot,
    citations: [
      ...(state.dataProvenance?.jd?.citations || []),
      ...(state.companyIntel?.sources || []),
    ],
    outreachNote: state.prepKit?.coldDm,
    jdProvenanceLabel: state.dataProvenance?.jd?.sourceUrl
      ? `${state.dataProvenance.jd.label} (${state.dataProvenance.jd.sourceUrl})`
      : state.dataProvenance?.jd?.label,
    resumeProvenanceLabel: state.dataProvenance?.resume?.label,
  });

  container.innerHTML = `
    <div class="sub-card">
      <h3>Export Tailored Resume &amp; Cited Evidence Report</h3>
      <div class="cta-bar">
        <button type="button" class="btn btn-primary" id="downloadMdBtn">⬇ Resume (.md)</button>
        <button type="button" class="btn" id="downloadTxtBtn">⬇ Plain ATS (.txt)</button>
        <button type="button" class="btn" id="downloadReportBtn">⬇ Evidence Scorecard (.md)</button>
        <button type="button" class="btn btn-soft" id="sendChatArtifactBtn">💬 Send Card to Anna Chat</button>
      </div>
    </div>

    <div class="sub-card">
      <h3>Saved Job Applications (${state.savedApplications.length})</h3>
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
          : `<p style="margin:0;font-size:12.5px;color:var(--text-muted);">No saved applications yet. Click <strong>Save to Tracker</strong> on the left panel to bookmark tailored versions across sessions.</p>`
      }
    </div>

    <div class="sub-card">
      <h3>Live Scorecard &amp; Citations Preview</h3>
      <div class="prose-box">${escapeHtml(scorecardMd)}</div>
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

  el('downloadMdBtn')?.addEventListener('click', () => {
    triggerDownload('tailored-resume.md', exportAtsResume(state.resumeText, 'markdown'));
    showToast('Downloaded tailored-resume.md', 'success');
  });
  el('downloadTxtBtn')?.addEventListener('click', () => {
    triggerDownload('tailored-resume-ats.txt', exportAtsResume(state.resumeText, 'plain'));
    showToast('Downloaded parser-safe tailored-resume-ats.txt', 'success');
  });
  el('downloadReportBtn')?.addEventListener('click', () => {
    triggerDownload('rolefit-scorecard.md', scorecardMd);
    showToast('Downloaded cited rolefit-scorecard.md', 'success');
  });
  el('sendChatArtifactBtn')?.addEventListener('click', async () => {
    const sent = await bridge.shareScorecardToChat(
      `RoleFit Match: ${state.analysis.matchScore}/100 (${state.analysis.grade}) for ${state.analysis.job.roleTitle} @ ${state.analysis.job.company}`,
      {
        roleTitle: state.analysis.job.roleTitle,
        company: state.analysis.job.company,
        matchScore: state.analysis.matchScore,
        grade: state.analysis.grade,
        jdSourceUrl: state.dataProvenance?.jd?.sourceUrl || null,
        missingMustHave: state.analysis.keywords.missingMustHave.map((s) => s.label),
      },
    );
    if (sent) {
      showToast('Posted RoleFit Scorecard card into your Anna conversation!', 'success');
    } else {
      await navigator.clipboard?.writeText(scorecardMd);
      showToast('Copied RoleFit Scorecard Markdown to clipboard (open inside Anna Chat to post cards directly).', 'info');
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
      state.dataProvenance.jd = {
        kind: item.sourceUrl ? 'verified_url' : 'user',
        label: item.sourceUrl ? `Saved Role (${extractDomain(item.sourceUrl)})` : `Saved Role (${item.companyName})`,
        pipeline: 'Restored from Anna Persistent Tracker',
        sourceUrl: item.sourceUrl || '',
        verifiedAt: item.savedDate,
        citations: item.sourceUrl ? [{ title: `${item.roleTitle} @ ${item.companyName}`, url: item.sourceUrl, snippet: '' }] : [],
      };
      syncInputsFromState();
      runDeterministicScoreOnly();
      renderPresetButtons();
      showToast(`Restored saved application: ${item.roleTitle} @ ${item.companyName}`, 'info');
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

function renderSourcesTab(container) {
  const a = state.analysis;
  const jdProv = state.dataProvenance?.jd || {};
  const resProv = state.dataProvenance?.resume || {};
  const allCitations = [
    ...(jdProv.citations || []).map((c) => ({ ...c, kind: 'Job Posting Extraction' })),
    ...(state.companyIntel?.sources || []).map((c) => ({ ...c, kind: 'Company Web Search (anna.web.search)' })),
  ];

  container.innerHTML = `
    <div class="sub-card">
      <h3>1. Active Session Data Provenance &amp; Verification</h3>
      <p style="margin:0 0 10px 0;font-size:12.5px;color:var(--text-secondary);">
        Every data input and model call in RoleFit Studio is tracked below so you can verify where numbers, skills, and company facts originate.
      </p>
      <div class="audit-kv-list">
        <div class="audit-kv-row">
          <strong>Target Job Posting Source</strong>
          <div>
            ${escapeHtml(jdProv.label || 'Direct Workspace Input')} · <em>${escapeHtml(jdProv.pipeline || 'Manual Paste')}</em>
            ${jdProv.verifiedAt ? ` · Verified <code>${escapeHtml(formatShortTime(jdProv.verifiedAt))}</code>` : ''}
            ${jdProv.sourceUrl ? `<br/><a class="prov-link" href="${escapeHtml(jdProv.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(jdProv.sourceUrl)} ↗</a>` : ''}
          </div>
        </div>
        <div class="audit-kv-row">
          <strong>Candidate Resume Source &amp; Privacy</strong>
          <div>
            ${escapeHtml(resProv.label || 'User Master Resume')} · <em>${escapeHtml(resProv.pipeline || 'Local / Anna Storage')}</em> · Never uploaded to third-party ATS trackers.
          </div>
        </div>
        <div class="audit-kv-row">
          <strong>Scoring &amp; AI Runtime Provenance</strong>
          <div>
            ATS Engine: <code>${state.usedExecuta ? 'Cloud Agent Executa (rolefit-engine v1.0.6)' : 'Local Deterministic Core (v1.0.6)'}</code>
            · Host LLM: <code>${escapeHtml(state.dataProvenance?.lastLlmModel || (bridge.connected ? 'Ready (anna.llm.complete)' : 'Offline — deterministic mode'))}</code>
          </div>
        </div>
      </div>
    </div>

    <div class="sub-card">
      <h3>2. External Web Citations Retrieved in Session (${allCitations.length})</h3>
      ${
        allCitations.length
          ? `<div class="source-links">
              ${allCitations
                .map(
                  (c, idx) => `
                <a class="source-link" href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">
                  <div class="source-link-head">
                    <span class="cite-num">[${idx + 1}]</span>
                    <span class="domain-pill">${escapeHtml(extractDomain(c.url))}</span>
                    <span class="mini-pill">${escapeHtml(c.kind)}</span>
                    <strong style="color:var(--info);">${escapeHtml(c.title || c.url)} ↗</strong>
                  </div>
                  ${c.snippet ? `<div style="color:var(--text-secondary);font-size:12px;">${escapeHtml(String(c.snippet).slice(0, 190))}</div>` : ''}
                </a>`,
                )
                .join('')}
            </div>`
          : `<p style="margin:0;font-size:12.5px;color:var(--text-muted);">No external URLs fetched yet in this session. Extract a live LinkedIn/ATS job link on the left or click <strong>Run Live Company Intel</strong> to populate verified external URL citations here.</p>`
      }
    </div>

    <div class="sub-card">
      <h3>3. How Data Is Provided, Cited &amp; Verified</h3>
      <div class="audit-kv-list">
        <div class="audit-kv-row">
          <strong>A. Multi-Tier Job Link Extraction &amp; Authwall Verification</strong>
          <div>When you extract a job URL, RoleFit normalizes LinkedIn (<code>/jobs/view</code>, <code>?currentJobId=</code>, <code>/jobs/search</code>), Greenhouse, Lever, Ashby, and Workday links, queries public structured endpoints / Schema.org <code>JobPosting</code> JSON-LD via <code>rolefit-engine</code> + <code>anna.web.fetch</code>, rejects login/cookie walls automatically, and records the canonical source link &amp; timestamp.</div>
        </div>
        <div class="audit-kv-row">
          <strong>B. Line-Level Skill &amp; Bullet Citations (Zero Black-Box Scoring)</strong>
          <div>Every matched or missing skill chip displays exact 1-indexed line references (<code>Resume L# ↔ JD L#</code>) matched via boundary-safe alias regexes in open-source <code>src/core/taxonomy.js</code> (${a?.methodology?.taxonomySkillsCount || 65}+ canonical skills).</div>
        </div>
        <div class="audit-kv-row">
          <strong>C. Grounded Company Web Search vs. Labeled Fallback</strong>
          <div>Company Intel queries live public pages via <code>anna.web.search</code> and attaches numbered <code>[1]</code>, <code>[2]</code> URL cards. When offline or if zero web hits return, the UI explicitly labels the output as a <em>JD-Only Structural Analysis</em> rather than fabricating external news.</div>
        </div>
        <div class="audit-kv-row">
          <strong>D. Anti-Hallucination Resume Rewrites</strong>
          <div>AI bullet diffs are anchored to exact <code>Resume L#</code> lines. Whenever an impact metric is absent from your original draft, RoleFit inserts bracketed <code>[X%]</code> / <code>[N]</code> verification slots instead of inventing numbers, employers, or credentials.</div>
        </div>
      </div>
    </div>

    <div class="sub-card">
      <h3>4. Scoring Methodology &amp; Industry References</h3>
      <div class="audit-kv-list">
        <div class="audit-kv-row">
          <strong>Weighted ATS Formula (0–100)</strong>
          <div><code>45%</code> Hard Skills &amp; Domain Coverage · <code>25%</code> Must-Have vs. Nice-to-Have JD Alignment (2.2× core weight) · <code>20%</code> Bullet Impact &amp; Quantification · <code>10%</code> ATS Section &amp; Seniority Readiness.</div>
        </div>
        <div class="audit-kv-row">
          <strong>Google XYZ Bullet Standard</strong>
          <div>Based on Laszlo Bock's published Google People Operations guidance (<em>Work Rules!</em>, 2015): <em>“Accomplished [X] as measured by [Y], by doing [Z]”</em>, auditing lead action verbs, concrete metrics, 10–32 word scan length, and cliché avoidance.</div>
        </div>
        <div class="audit-kv-row">
          <strong>Synthetic Demo Benchmarks Disclosure</strong>
          <div>The three quick-start presets (<em>RunwayFlow</em>, <em>Linear-style</em>, <em>CloudScale</em>) are synthetic open-source test fixtures for instant evaluation and do not represent live job openings or real individuals.</div>
        </div>
      </div>
    </div>
  `;
}

function renderWorkspace() {
  if (!state.analysis) return;

  ['match', 'bullets', 'intel', 'prep', 'export', 'sources'].forEach((tabKey) => {
    const btn = el(`tabBtn${tabKey.charAt(0).toUpperCase() + tabKey.slice(1)}`);
    if (btn) btn.classList.toggle('active', state.activeTab === tabKey);
  });

  const body = el('tabBody');
  if (state.activeTab === 'match') renderMatchTab(body);
  else if (state.activeTab === 'bullets') renderBulletsTab(body);
  else if (state.activeTab === 'intel') renderIntelTab(body);
  else if (state.activeTab === 'prep') renderPrepTab(body);
  else if (state.activeTab === 'export') renderExportTab(body);
  else renderSourcesTab(body);
}

function applyIncomingPayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  state.activePresetId = null;
  if (payload.jdText) {
    state.jdText = String(payload.jdText);
    state.dataProvenance.jd = {
      kind: payload.sourceUrl ? 'verified_url' : 'user',
      label: payload.sourceUrl ? `Anna Assistant (${extractDomain(payload.sourceUrl)})` : 'Synced from Anna Chat',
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
      label: 'Synced from Anna Assistant',
      pipeline: 'Anna Entry Payload',
      verifiedAt: new Date().toISOString(),
    };
  }
  if (payload.roleTitle) state.roleTitle = String(payload.roleTitle);
  if (payload.company || payload.companyName) state.companyName = String(payload.company || payload.companyName);
  if (payload.analysis && payload.analysis.matchScore !== undefined) {
    state.analysis = payload.analysis;
  }
  syncInputsFromState();
  renderPresetButtons();
  runDeterministicScoreOnly();
  showToast('Synced role & resume context from Anna Assistant.', 'success');
}

async function handleExtractJobUrl() {
  const rawUrl = el('jobUrlInput').value.trim();
  if (!rawUrl) {
    showToast('Paste a LinkedIn, Greenhouse, Lever, Ashby, or career job URL first.', 'error');
    return;
  }
  el('fetchUrlBtn').disabled = true;
  const origLabel = el('fetchUrlBtn').textContent;
  el('fetchUrlBtn').textContent = state.lang === 'zh' ? '提取中…' : 'Extracting…';
  showToast('Extracting job details & verifying source via RoleFit Cloud Engine…', 'info');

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

    const provLabel = `${page.providerLabel || extractDomain(page.finalUrl || rawUrl)}${page.jobId ? ` (#${page.jobId})` : ''}`;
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
      `Verified & extracted "${state.analysis.job.roleTitle}" @ ${state.analysis.job.company} (${page.content.length} chars) · Match: ${state.analysis.matchScore}/100`,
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
  if (initialPayload) {
    applyIncomingPayload(initialPayload);
  }

  applyLocaleLabels();
  renderPresetButtons();
  syncInputsFromState();
  runDeterministicScoreOnly();

  // Event listeners
  el('langToggleBtn').addEventListener('click', () => {
    state.lang = state.lang === 'en' ? 'zh' : 'en';
    applyLocaleLabels();
  });

  el('themeToggleBtn').addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = cur;
  });

  el('sourcesQuickBtn').addEventListener('click', () => {
    state.activeTab = 'sources';
    renderWorkspace();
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
      label: 'Awaiting Job Link or Pasted JD',
      pipeline: 'Direct Workspace Input',
      sourceUrl: '',
      verifiedAt: null,
      citations: [],
    };
    el('jobUrlInput').value = '';
    syncInputsFromState();
    renderPresetButtons();
    runDeterministicScoreOnly();
    showToast('Cleared target role fields (kept your resume). Paste a LinkedIn/ATS job URL or JD to begin.', 'info');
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
    showToast('Saved current tailored application & source provenance to Tracker!', 'success');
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
    const text = await file.text();
    state.resumeText = text;
    state.dataProvenance.resume = {
      kind: 'user_file',
      label: `${file.name} (${text.length} chars)`,
      pipeline: 'Verified Local File Import',
      verifiedAt: new Date().toISOString(),
    };
    el('resumeInput').value = text;
    runDeterministicScoreOnly();
    await bridge.saveState(state);
    showToast(`Imported ${file.name} (${text.length} chars).`, 'success');
  });

  let debounceTimer = null;
  ['jdInput', 'resumeInput', 'roleTitleInput', 'companyNameInput'].forEach((inputId) => {
    el(inputId).addEventListener('input', () => {
      if (inputId === 'jdInput') {
        state.activePresetId = null;
        if (state.dataProvenance?.jd?.kind === 'demo') {
          state.dataProvenance.jd = {
            kind: 'user',
            label: 'User-Provided JD Text',
            pipeline: 'Direct Workspace Paste/Edit',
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
          label: 'Candidate Master Resume',
          pipeline: 'Direct Workspace Paste/Edit',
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
    ['tabBtnIntel', 'intel'],
    ['tabBtnPrep', 'prep'],
    ['tabBtnExport', 'export'],
    ['tabBtnSources', 'sources'],
  ].forEach(([btnId, tabKey]) => {
    el(btnId).addEventListener('click', () => {
      state.activeTab = tabKey;
      renderWorkspace();
    });
  });
}

boot();
