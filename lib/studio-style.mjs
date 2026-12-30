export const studioStyle = `
.studio [hidden]{display:none!important}
.s-nav,.s-between,.s-filters{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.s-nav{padding:0 22px;background:white;border-bottom:1px solid var(--rule);flex:none;gap:6px}
.s-tab,.s-refresh{padding:11px 14px;color:#506079;border:0;border-radius:0;border-bottom:3px solid transparent}
.s-tab[aria-pressed=true]{background:#eff0ff;border-bottom-color:#504acb;color:#3c38bc}
.s-chip{margin-left:3px;font-size:12px;padding:4px 8px}
.s-danger{color:#a11b38}
.s-status{font-weight:600;color:var(--green);font-size:12px;display:flex;align-items:center;gap:7px;margin:0 4px}
.s-status:before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}
.s-status.s-warn{color:#ad4b05}
.s-save,.s-hint{color:var(--muted);font-size:13px;line-height:1.55;overflow-wrap:anywhere}
.s-save{font-size:12px}.deferred{opacity:.72}
.s-view{flex:1;min-height:0;overflow:auto;padding:24px max(20px,calc((100vw - 1250px)/2)) 64px}
.s-heading h1{font-size:28px;letter-spacing:-.7px;margin-bottom:5px}
.s-card{display:flex;flex-direction:column;align-items:flex-start;gap:10px;background:white;border:1px solid var(--rule);border-radius:12px;margin:16px 0;padding:20px;min-width:0;overflow-wrap:anywhere}
.s-card>.row,.s-details>.row{flex-wrap:wrap}
.s-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(275px,100%),1fr));width:100%;gap:14px;margin:8px 0}
.s-grid .s-card{margin:0;background:linear-gradient(112deg,#fafbff,#f3f6fd);gap:6px}
.s-tag,.s-cap{font-size:11px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:#5d6579}
.s-tag{border-radius:6px;padding:4px 8px;white-space:nowrap;background:#eef1f7;letter-spacing:.3px}
.s-tag.passed{background:#d7f8eb;color:#046142}.s-tag.failed,.s-tag.missing{background:#ffeaee;color:#ab1e40}
.s-tag.inconclusive,.s-tag.skipped{background:#fff0d4;color:#945000}
.s-number{font-size:29px;font-weight:690;letter-spacing:-1px}
.s-card h2{font-size:18px;line-height:1.35}
.s-details{border-top:1px solid var(--rule);width:100%;padding:10px 0}
.s-details summary{cursor:pointer;font-weight:600}.s-details[open] summary{margin-bottom:12px}
.s-scroll{overflow:auto;width:100%;max-height:55vh;margin:10px 0;border:1px solid var(--rule);border-radius:10px}
.s-table{width:100%;border-collapse:collapse;font-size:13px;background:white;text-align:left}
.s-table th,.s-table td{padding:11px 12px;border-bottom:1px solid #e7eaf0;vertical-align:top;overflow-wrap:anywhere;max-width:420px}
.s-table th{position:sticky;top:0;background:#f0f3fa;white-space:nowrap;color:#435574}
.s-table td:first-child{font-family:var(--mono);min-width:155px}
.s-between{justify-content:space-between;margin-top:18px}
.s-card>.s-between{margin:0;width:100%}.s-card .path{overflow-wrap:anywhere;white-space:normal}
.s-card .row{min-width:0;flex-wrap:wrap}.s-card>.s-between .row h2{min-width:0}
.s-search{background:linear-gradient(105deg,#f5f5ff,#fff);border-color:#d5d6f6}
.s-search input{flex:1 1 240px}.s-search progress{width:100%}.s-search .s-filters{max-width:730px}
.studio #dialogBody>.row{flex-wrap:wrap}.s-card .s-tag{max-width:100%;overflow:hidden;text-overflow:ellipsis}
.s-filters{align-items:flex-end;width:100%}.s-label{display:grid;gap:6px;min-width:120px;flex:1}
.s-input{display:block;min-width:0;max-width:100%;padding:8px 10px}
.s-columns{display:grid;grid-template-columns:1fr 1fr;gap:10px}.s-side{min-width:0}
.s-code{background:#f5f6fb;padding:12px;max-height:36vh;font:12px/1.6 var(--mono);overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.studio #inspector .row{flex-wrap:wrap}
.studio #dialogBody>.s-input{margin:10px 0;width:100%}
@media(max-width:820px){.s-nav{padding:0 7px;gap:3px}.s-tab,.s-refresh{padding:8px}.s-save{display:none}.s-card{padding:13px}.s-view{padding:14px}.s-columns{grid-template-columns:1fr}.s-card h2{font-size:16px}.s-nav>.spacer{display:none}.s-status{margin-left:auto}}
@media(max-width:480px){.s-tab{flex:1;font-size:12px;padding:8px 4px}.s-nav>.s-tag{font-size:9px}.s-nav{padding:0 6px 3px}.s-status{font-size:11px}.s-nav .s-refresh{padding:5px}.s-grid{grid-template-columns:1fr}}
`;
