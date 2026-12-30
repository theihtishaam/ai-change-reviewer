import { createHash } from 'node:crypto';
import { investigationTools } from './studio-tools.mjs';
import { studioBootstrap, studioUI } from './studio-ui.mjs';
import { studioStyle } from './studio-style.mjs';
import { agentApi } from './agent-review.mjs';
import { dashboardAgents } from './dashboard-agents.mjs';
import { acceptedPatch } from './dashboard-diff.mjs';
import { displayRows } from './dashboard-lines.mjs';
import { reviewState } from './dashboard-state.mjs';
import { dashboardClient } from './dashboard-client.mjs';
import { dashboardStyle } from './dashboard-style.mjs';
import { verificationData } from './dashboard-verification.mjs';
import { dashboardReplay } from './dashboard-replay.mjs';
import { validateReplay } from './replay-evidence.mjs';

// The same trusted script runs for every snapshot. Repository data remains
// inert JSON, even if a file contains a closing script tag or HTML comments.
const normalize = text => text.replaceAll('\r\n', '\n');
const digest = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
export function dashboardHtml(report, { replay, reviewJSON, studio = false } = {}) {
  const snapshot = { ...report };
  delete snapshot.reviewJSON;
  delete snapshot.replay;
  if (replay !== undefined || reviewJSON !== undefined) {
    const review = reviewState(report);
    review.importJSON(reviewJSON);
    if (replay !== undefined) snapshot.replay = validateReplay(report, review.decisions, replay);
    else if (Object.keys(review.decisions).length) throw new Error('Preloaded agent notes must leave every decision pending.');
    snapshot.reviewJSON = review.exportJSON();
  }
  const script = studio ? normalize(`'use strict';
(${studioBootstrap})(${studioUI}, ${investigationTools}, ${dashboardClient}, ${reviewState}, ${acceptedPatch}, ${displayRows}, ${verificationData}, ${dashboardReplay}, ${validateReplay}, ${agentApi}, ${dashboardAgents});`) : normalize(`'use strict';
(${dashboardClient})(JSON.parse(document.getElementById('snapshot').textContent),
  ${reviewState}, ${acceptedPatch}, ${displayRows}, ${verificationData}, ${dashboardReplay}, ${validateReplay},
  ${agentApi}, ${dashboardAgents});`);
  const css = normalize(dashboardStyle + (studio ? studioStyle : ''));
  const payload = JSON.stringify(snapshot).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${studio ? "connect-src 'self'; " : ''}script-src ${digest(script)}; style-src ${digest(css)}; base-uri 'none'; form-action 'none'; object-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI Change Reviewer${report.demo ? ' · Demo' : ''}</title>
<style>${css}</style>
</head>
<body>
<noscript>Open this file in a browser with JavaScript enabled to review changes offline.</noscript>
<header>
  <div class="brand"><svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="9" fill="#79e4bb"/><path d="M8 11h7m-3.5 5.5v7m-3.5-3.5h7m3-5 2.5 2.5L25 12" fill="none" stroke="#101f2e" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><strong>AI Change Reviewer</strong></div>
  <span class="environment">${report.demo ? 'Demo' : 'Local snapshot'}</span>
  <div class="spacer"></div>
  <div id="headerActions" class="actions"></div>
</header>
<div class="workspace">
  <aside id="sidebar">
    <div class="panelTop">
      <div class="row"><h2>Changed files</h2><span class="count" id="fileCount"></span><div class="spacer"></div><span id="totals" class="stats"></span><button class="mobile" id="closeList" aria-label="Close files">×</button></div>
      <div class="search"><span id="searchIcon"></span><input id="search" type="search" aria-label="Search files" placeholder="Search files…" autocomplete="off" spellcheck="false"><kbd>/</kbd></div>
      <select id="filter" aria-label="Filter changed files"><option value="all">All files</option><option value="remaining">Needs review</option><option value="accepted">Accepted</option><option value="rejected">Rejected</option><option value="mixed">Mixed decisions</option><option value="issues">With findings</option><option value="hidden">Preview unavailable</option><option value="notes">With notes</option></select>
    </div>
    <nav id="files" aria-label="Changed files"></nav>
    <div id="progress"></div>
  </aside>
  <main>
    <div class="summary row" id="summary"></div>
    <div id="inspector"></div>
    <section id="canvas" tabindex="0" aria-label="Code comparison"></section>
    <div id="footer" class="row"></div>
  </main>
</div>
<dialog id="dialog" aria-labelledby="dialogTitle"><div class="row"><h2 id="dialogTitle"></h2><div class="spacer"></div><button id="closeDialog" aria-label="Close">×</button></div><div id="dialogBody"></div></dialog>
<input type="file" id="upload" accept=".json,application/json" hidden>
<input type="file" id="verification" accept=".json,application/json" hidden>
<input type="file" id="replayUpload" accept=".json,application/json" hidden>
<div role="status" id="toast" hidden></div>
<script id="snapshot" type="application/json">${payload}</script>
<script>${script}</script>
</body></html>\n`;
}
