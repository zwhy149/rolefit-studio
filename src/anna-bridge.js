/**
 * Anna AI OS Host Bridge + Standalone Local Fallback.
 *
 * Uses only implemented Anna Host API methods:
 *   - anna.tools.invoke
 *   - anna.llm.complete
 *   - anna.web.search
 *   - anna.web.fetch
 *   - anna.storage.get / anna.storage.set
 *   - anna.chat.append_artifact
 *   - anna.window.set_title
 */

import {
  extractLinkedInJobId,
  isAuthWallOrInvalidJobContent,
  normalizeJobUrl,
  parseJobPayload,
} from './core/index.js';

const STORAGE_KEY_LOCAL = 'rolefit-studio:v1:state';

function isLikelyAnnaIframe() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.has('wid') || params.has('t') || window.parent !== window;
}

function unwrapRpc(resp) {
  if (!resp || typeof resp !== 'object') return resp;
  if ('ok' in resp) {
    if (!resp.ok) {
      const msg = resp.error?.message || resp.error?.code || 'Host RPC error';
      const err = new Error(msg);
      err.code = resp.error?.code;
      throw err;
    }
    return resp.result;
  }
  return resp;
}

function extractJsonBlock(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  }
  throw new Error('Model response did not contain a valid JSON object.');
}

export class StudioHostBridge {
  constructor() {
    this.anna = null;
    this.connected = false;
    this.theme = 'light';
    this.locale = 'en';
    this._payloadHandlers = [];
    this._themeHandlers = [];
    this._localeHandlers = [];
  }

  getBundledToolId(handle = 'rolefit-engine') {
    if (typeof window !== 'undefined' && window.__ANNA_TOOL_IDS__?.[handle]) {
      return window.__ANNA_TOOL_IDS__[handle];
    }
    return 'tool-dev-rolefit-engine';
  }

  async init() {
    if (!isLikelyAnnaIframe()) {
      this._applyStandaloneDefaults();
      return false;
    }

    try {
      const sdkPath = '/static/anna-apps/_sdk/latest/index.js';
      const mod = await import(/* @vite-ignore */ sdkPath);
      const anna = await Promise.race([
        mod.AnnaAppRuntime.connect(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('connect_timeout')), 3500)),
      ]);
      this.anna = anna;
      this.connected = true;

      if (typeof anna.onThemeChange === 'function') {
        anna.onThemeChange(({ theme }) => {
          if (theme) {
            this.theme = theme;
            document.documentElement.dataset.theme = theme;
            this._themeHandlers.forEach((fn) => fn(theme));
          }
        });
      }
      if (typeof anna.onLocaleChange === 'function') {
        anna.onLocaleChange(({ lang }) => {
          if (lang) {
            this.locale = lang.startsWith('zh') ? 'zh' : 'en';
            this._localeHandlers.forEach((fn) => fn(this.locale));
          }
        });
      }
      if (typeof anna.on === 'function') {
        anna.on('entry_payload', (payload) => {
          if (payload) this._payloadHandlers.forEach((fn) => fn(payload));
        });
      }
      return true;
    } catch {
      this._applyStandaloneDefaults();
      return false;
    }
  }

  _applyStandaloneDefaults() {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      this.theme = 'dark';
    }
  }

  getInitialEntryPayload() {
    return this.anna?.entryPayload || null;
  }

  onEntryPayload(fn) {
    this._payloadHandlers.push(fn);
  }

  onLocaleChange(fn) {
    this._localeHandlers.push(fn);
  }

  async loadState() {
    if (this.connected && this.anna?.storage) {
      try {
        const res = unwrapRpc(await this.anna.storage.get({ key: 'workspace_v1' }));
        if (res?.value && typeof res.value === 'object') {
          return res.value;
        }
        if (this.anna.runtimeState?.workspace_v1) {
          return this.anna.runtimeState.workspace_v1;
        }
      } catch {
        // Fall through to localStorage
      }
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY_LOCAL);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async saveState(state) {
    const compact = {
      resumeText: String(state.resumeText || '').slice(0, 32000),
      jdText: String(state.jdText || '').slice(0, 24000),
      roleTitle: String(state.roleTitle || '').slice(0, 120),
      companyName: String(state.companyName || '').slice(0, 120),
      activePresetId: state.activePresetId || null,
      dataProvenance: state.dataProvenance || null,
      savedApplications: Array.isArray(state.savedApplications) ? state.savedApplications.slice(0, 25) : [],
      updatedAt: new Date().toISOString(),
    };

    try {
      localStorage.setItem(STORAGE_KEY_LOCAL, JSON.stringify(compact));
    } catch {
      // Ignore quota errors in restricted sandboxes
    }

    if (this.connected && this.anna?.storage) {
      try {
        await this.anna.storage.set({ key: 'workspace_v1', value: compact });
      } catch {
        // Non-fatal
      }
    }
  }

  async updateWindowTitle(title) {
    if (this.connected && this.anna?.window) {
      try {
        await this.anna.window.set_title({ title: String(title || 'RoleFit Studio').slice(0, 110) });
      } catch {
        // Non-fatal on mobile stack
      }
    }
  }

  async invokeEngine(method, args, timeoutMs = 35000) {
    if (!this.connected || !this.anna?.tools) {
      return { usedExecuta: false, data: null };
    }
    const anna = this.anna;
    const toolId = this.getBundledToolId('rolefit-engine');
    const resp = unwrapRpc(
      await anna.tools.invoke({
        tool_id: toolId,
        method,
        args,
        timeoutMs,
      }),
    );
    const payload = resp?.result ?? resp;
    if (payload?.success && payload?.data) {
      return { usedExecuta: true, data: payload.data };
    }
    if (
      payload?.matchScore !== undefined ||
      payload?.roleTitle !== undefined ||
      payload?.jdText !== undefined
    ) {
      return { usedExecuta: true, data: payload };
    }
    throw new Error(payload?.error || 'Executa returned an unexpected payload');
  }

  async completePrompt(systemPrompt, userPrompt, maxTokens = 1800) {
    if (!this.connected || !this.anna?.llm) {
      throw new Error('ANNA_OFFLINE');
    }
    const anna = this.anna;
    const messages = [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `${systemPrompt}\n\n---\n\n${userPrompt}`,
        },
      },
    ];

    let reply = unwrapRpc(
      await anna.llm.complete({
        messages,
        maxTokens,
      }),
    );

    // Guard against reasoning models consuming token budget when mandatory thinking is active
    const visibleText = reply?.content?.text || '';
    if (reply?.stopReason === 'maxTokens' && !visibleText.trim()) {
      reply = unwrapRpc(
        await anna.llm.complete({
          messages,
          maxTokens: Math.min(8192, maxTokens * 3),
        }),
      );
    }

    const text = reply?.content?.text || '';
    if (!text.trim()) {
      throw new Error('Model returned an empty completion.');
    }
    return {
      text,
      model: reply?.model || 'anna-host-llm',
    };
  }

  async completeJson(systemPrompt, userPrompt, maxTokens = 2000) {
    const { text, model } = await this.completePrompt(systemPrompt, userPrompt, maxTokens);
    return { data: extractJsonBlock(text), model };
  }

  /**
   * 3-Tier Resilient Job Link Extraction Waterfall:
   *  Tier 1: Bundled Cloud Agent Executa (`rolefit-engine` -> `extract_job_posting`)
   *          Handles LinkedIn Guest API (`/jobs-guest/jobs/api/jobPosting/{id}`),
   *          LinkedIn `?currentJobId=`, Greenhouse/Lever JSON APIs & Schema.org JSON-LD.
   *  Tier 2: Anna Host `anna.web.fetch` across normalized public candidate URLs,
   *          validated by `parseJobPayload` + authwall rejection guards.
   *  Tier 3: Anna Host `anna.web.search` + mirror fetch / grounded snippet synthesis
   *          for authwalled or JS-only pages, with explicit source URL citations.
   */
  async fetchJobUrl(rawUrl) {
    let info = normalizeJobUrl(rawUrl);

    if (!this.connected) {
      throw new Error(
        'Cross-origin job URL extraction runs via Anna Cloud Agent (`rolefit-engine` + `anna.web.fetch`). Open RoleFit Studio inside Anna AI OS or paste the JD text directly when offline.',
      );
    }

    const anna = this.anna;
    const tierDiagnostics = [];

    // Tier 1: Cloud Agent Executa `extract_job_posting`
    if (anna?.tools) {
      try {
        const execRes = await this.invokeEngine(
          'extract_job_posting',
          { url: info.normalizedUrl },
          35000,
        );
        const data = execRes?.data;
        if (
          execRes?.usedExecuta &&
          data?.jdText &&
          !isAuthWallOrInvalidJobContent(data.jdText, data.roleTitle)
        ) {
          const finalUrl = data.sourceUrl || info.canonicalUrl;
          return {
            title: data.roleTitle || '',
            roleTitle: data.roleTitle || '',
            company: data.company || '',
            location: data.location || '',
            content: data.jdText,
            finalUrl,
            provider: data.provider || info.provider,
            providerLabel: data.providerLabel || info.providerLabel,
            jobId: data.jobId || info.jobId || '',
            extractionMethod: data.extractionMethod || 'executa_extract_job_posting',
            pipeline: 'Cloud Agent Executa (extract_job_posting)',
            verifiedAt: data.verifiedAt || new Date().toISOString(),
            citations: [
              {
                title: `${data.roleTitle || 'Job Posting'}${data.company ? ` — ${data.company}` : ''}`,
                url: finalUrl,
                snippet: data.jdText.slice(0, 220),
              },
            ],
          };
        }
      } catch (err) {
        tierDiagnostics.push(`Executa: ${err.message}`);
      }
    }

    // Tier 2: Anna Host Web Fetch (`anna.web.fetch`) on normalized public endpoints
    if (anna?.web?.fetch) {
      try {
        // Resolve LinkedIn search page jobId first if needed
        if (info.isSearchListing && info.guestSearchUrl) {
          try {
            const searchPageRes = unwrapRpc(
              await anna.web.fetch({ urls: [info.guestSearchUrl], max_chars: 16000 }),
            );
            const sp = searchPageRes?.pages?.[0];
            if (sp?.ok && sp?.content) {
              const foundId =
                sp.content.match(/jobPosting[:/](\d{6,15})/i)?.[1] ||
                extractLinkedInJobId(sp.content);
              if (foundId) {
                const orig = info.originalUrl;
                info = normalizeJobUrl(`https://www.linkedin.com/jobs/view/${foundId}/`);
                info.originalUrl = orig;
              }
            }
          } catch {
            // Continue to candidateFetchUrls
          }
        }

        const res = unwrapRpc(
          await anna.web.fetch({
            urls: info.candidateFetchUrls.slice(0, 3),
            max_chars: 24000,
          }),
        );
        const pages = Array.isArray(res?.pages) ? res.pages : [];
        for (const page of pages) {
          if (!page?.ok || !page?.content) {
            if (page?.error) tierDiagnostics.push(`web.fetch: ${page.error}`);
            continue;
          }
          const parsed = parseJobPayload({
            rawBody: page.content,
            url: page.final_url || info.canonicalUrl,
            norm: info,
          });
          const cleanTitle = (parsed?.roleTitle || page.title || '')
            .replace(/\s*[|\-–—]\s*(?:LinkedIn|Greenhouse|Lever|Ashby|Indeed).*$/i, '')
            .trim();
          if (parsed?.jdText && !isAuthWallOrInvalidJobContent(parsed.jdText, cleanTitle)) {
            const finalUrl = parsed.sourceUrl || page.final_url || info.canonicalUrl;
            return {
              title: cleanTitle,
              roleTitle: cleanTitle,
              company: parsed.company || '',
              location: parsed.location || '',
              content: parsed.jdText,
              finalUrl,
              provider: parsed.provider || info.provider,
              providerLabel: parsed.providerLabel || info.providerLabel,
              jobId: parsed.jobId || info.jobId || '',
              extractionMethod: parsed.extractionMethod || 'anna_web_fetch',
              pipeline: 'Anna Host Web Fetch (anna.web.fetch)',
              verifiedAt: parsed.verifiedAt || new Date().toISOString(),
              citations: [
                {
                  title: page.title || cleanTitle || finalUrl,
                  url: finalUrl,
                  snippet: parsed.jdText.slice(0, 220),
                },
              ],
            };
          }
        }
        tierDiagnostics.push('web.fetch: authwall or empty content');
      } catch (err) {
        tierDiagnostics.push(`web.fetch: ${err.message}`);
      }
    }

    // Tier 3: Anna Host Web Search (`anna.web.search`) + public mirror fetch / grounded extraction
    if (anna?.web?.search) {
      try {
        const queries = [];
        if (info.provider === 'linkedin' && info.jobId) {
          queries.push(
            `linkedin jobs "${info.jobId}" ${info.slugHints || ''}`.trim(),
          );
          if (info.slugHints) {
            queries.push(`${info.slugHints} job description responsibilities requirements`);
          }
        } else if (info.slugHints) {
          queries.push(`${info.providerLabel} ${info.slugHints} job description requirements`);
        } else {
          queries.push(`"${info.canonicalUrl}" job description`);
        }

        let searchResults = [];
        for (const q of queries) {
          const sRes = unwrapRpc(await anna.web.search({ query: q, max_results: 6 }));
          const hits = Array.isArray(sRes?.results) ? sRes.results : [];
          if (hits.length > 0) {
            searchResults = hits;
            break;
          }
        }

        if (searchResults.length > 0) {
          // Try fetching top non-LinkedIn public ATS/career mirror if present
          const mirrorUrls = searchResults
            .map((r) => r.url)
            .filter(
              (u) =>
                u &&
                /^https?:\/\//i.test(u) &&
                !/linkedin\.com\/(?:uas|authwall|jobs\/collections)/i.test(u),
            )
            .slice(0, 2);

          if (mirrorUrls.length > 0 && anna?.web?.fetch) {
            try {
              const mRes = unwrapRpc(await anna.web.fetch({ urls: mirrorUrls, max_chars: 20000 }));
              for (const mp of mRes?.pages || []) {
                if (!mp?.ok || !mp?.content) continue;
                const mParsed = parseJobPayload({
                  rawBody: mp.content,
                  url: mp.final_url || mirrorUrls[0],
                });
                if (mParsed?.jdText && !isAuthWallOrInvalidJobContent(mParsed.jdText, mParsed.roleTitle)) {
                  return {
                    title: mParsed.roleTitle || mp.title || '',
                    roleTitle: mParsed.roleTitle || mp.title || '',
                    company: mParsed.company || '',
                    location: mParsed.location || '',
                    content: mParsed.jdText,
                    finalUrl: mp.final_url || info.canonicalUrl,
                    provider: info.provider,
                    providerLabel: info.providerLabel,
                    jobId: info.jobId || '',
                    extractionMethod: 'anna_web_search_mirror_fetch',
                    pipeline: 'Anna Web Search + Public ATS Mirror',
                    verifiedAt: new Date().toISOString(),
                    citations: searchResults.slice(0, 4),
                  };
                }
              }
            } catch {
              // Fall through to snippet-grounded extraction
            }
          }

          // Grounded reconstruction strictly from verified search snippets (never invents unverified requirements)
          const combinedSnippets = searchResults
            .map((r, idx) => `[Source ${idx + 1}] ${r.title || ''}\nURL: ${r.url || ''}\n${r.snippet || ''}`)
            .join('\n\n');

          if (combinedSnippets.length >= 120) {
            if (anna?.llm) {
              try {
                const sys = [
                  'Extract structured job posting details STRICTLY from the provided web search snippets.',
                  'Do NOT invent qualifications not supported by the snippets or role title.',
                  'Return ONLY valid JSON: {"roleTitle": "string", "company": "string", "location": "string", "jdMarkdown": "clean markdown summary of role & requirements citing [Source N]"}',
                ].join('\n');
                const { data } = await this.completeJson(
                  sys,
                  JSON.stringify({ requestedUrl: info.originalUrl, slugHints: info.slugHints, searchResults }),
                  1400,
                );
                if (data?.jdMarkdown && String(data.jdMarkdown).trim().length >= 80) {
                  return {
                    title: data.roleTitle || searchResults[0]?.title || '',
                    roleTitle: data.roleTitle || '',
                    company: data.company || '',
                    location: data.location || '',
                    content: String(data.jdMarkdown).trim(),
                    finalUrl: info.canonicalUrl,
                    provider: info.provider,
                    providerLabel: info.providerLabel,
                    jobId: info.jobId || '',
                    extractionMethod: 'anna_web_search_grounded',
                    pipeline: 'Anna Web Search Grounded Synthesis',
                    verifiedAt: new Date().toISOString(),
                    citations: searchResults.slice(0, 5),
                  };
                }
              } catch {
                // Fall back to direct formatted snippets below
              }
            }

            return {
              title: searchResults[0]?.title || info.slugHints || 'Extracted Role',
              roleTitle: (searchResults[0]?.title || '').split(/[|\-–—]/)[0].trim(),
              company: '',
              location: '',
              content: `# ${searchResults[0]?.title || 'Job Posting Overview'}\nSource URL: ${info.canonicalUrl}\n\n${combinedSnippets}`,
              finalUrl: info.canonicalUrl,
              provider: info.provider,
              providerLabel: info.providerLabel,
              jobId: info.jobId || '',
              extractionMethod: 'anna_web_search_snippets',
              pipeline: 'Anna Web Search Snippets',
              verifiedAt: new Date().toISOString(),
              citations: searchResults.slice(0, 5),
            };
          }
        }
      } catch (err) {
        tierDiagnostics.push(`web.search: ${err.message}`);
      }
    }

    throw new Error(
      `Could not extract public job details from this ${info.providerLabel} URL (it may be expired, private, or behind a login wall). Paste the job description text directly below to continue.`,
    );
  }

  async searchCompanyWeb(companyName, roleTitle) {
    if (!this.connected || !this.anna?.web) {
      throw new Error('Live web search requires Anna AI OS (`anna.web.search`).');
    }
    const anna = this.anna;
    const query = `${companyName} product news engineering culture ${roleTitle}`.trim();
    const res = unwrapRpc(
      await anna.web.search({
        query,
        max_results: 6,
      }),
    );
    return {
      query,
      retrievedAt: new Date().toISOString(),
      results: Array.isArray(res?.results) ? res.results : [],
    };
  }

  async shareScorecardToChat(summary, scorecardData) {
    if (!this.connected || !this.anna?.chat) {
      return false;
    }
    const anna = this.anna;
    await anna.chat.append_artifact({
      artifact: {
        kind: 'app_event',
        summary,
        app_slug: 'rolefit-studio',
        data: scorecardData,
      },
    });
    return true;
  }
}
