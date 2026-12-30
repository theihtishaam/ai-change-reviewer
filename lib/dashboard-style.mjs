export const dashboardStyle = `
:root{--fg:#18233a;--muted:#5b6b80;--rule:#dce3ed;--green:#087451;--red:#b52b43;--indigo:#4644bf;--mono:"Cascadia Code",Consolas,"Liberation Mono",monospace}
*{box-sizing:border-box}
body{margin:0;background:#f4f6fa;color:var(--fg);font:14px/1.5 "Segoe UI",system-ui,sans-serif;height:100vh;height:100dvh;display:flex;flex-direction:column}
button,input,select,textarea{font:inherit;color:inherit;border:1px solid var(--rule);border-radius:7px;background:#fff}
button{font-weight:600;font-size:13px;cursor:pointer;padding:7px 11px;display:inline-flex;align-items:center;gap:6px;justify-content:center;line-height:1.4;transition:background .1s,border-color .1s}
button:hover:not(:disabled){background-color:#eef1fa;border-color:#afbdd4}
button:disabled{opacity:.51;cursor:default}
:focus-visible{outline:3px solid #8178ed;outline-offset:1px}
h1,h2,h3,p{margin:0}h1{font-size:22px;letter-spacing:-.45px;font-weight:660;line-height:1.3}
h2{font-size:16px;font-weight:650;letter-spacing:-.2px}
h3{font-size:14px;margin:20px 0 5px}
.icon{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round;flex:none;vertical-align:middle}
.row,.brand,header,.base,.actions,.fileTop,.toolbar,.hunkTop,.tabs,.search{display:flex;align-items:center;gap:9px}
.spacer{flex:1}
header{background:#142138;color:#fff;padding:14px 24px;gap:14px;flex:none}
.brand{font-size:18px;letter-spacing:-.4px;gap:11px}
.environment{font-size:11px;color:#c3d2e7;border:1px solid #42526d;padding:2px 7px;border-radius:5px;text-transform:uppercase;font-weight:650;letter-spacing:.9px}
.actions{gap:7px}
.ghost,.iconOnly{background:none;border-color:transparent}
header .ghost{color:#dce6f4}
header .save{background:transparent;color:#f0f5ff;border-color:#536177}
header .agentAction{background:#263952;color:#def5ff;border-color:#435a77}
header .agentAction .icon{color:#9fe8d6}
header button:not(.primary):hover:not(:disabled){background:#2d405f;border-color:#64748b}
.primary{color:white;background:var(--indigo);border-color:transparent}
.primary:hover:not(:disabled){background:#3635a0}
header .primary{background:#8aefc3;color:#0f322c}
header .primary:hover:not(:disabled){background:#abffdb}
.workspace{display:grid;grid-template-columns:clamp(270px,23vw,350px) minmax(0,1fr);min-height:0;flex:1}
aside,main{display:flex;flex-direction:column;min-height:0;min-width:0}
aside{background:#fff;border-right:1px solid var(--rule)}
.panelTop{padding:20px 18px 14px}
.count{font-weight:650;font-size:12px;color:#475569;background:#e9eef6;border-radius:6px;padding:1px 7px}
.search{background:#f8fafd;border:1px solid var(--rule);border-radius:7px;padding:7px 10px;margin:17px 0 9px;color:#617088}
.search input{border:none;min-width:0;width:100%;padding:0;background:transparent;color:var(--fg);font-size:13px}
.search:focus-within{outline:2px solid #8178ed}
.search input:focus{outline:none}
kbd{border:1px solid var(--rule);border-radius:4px;background:white;font:12px var(--mono);padding:2px 5px}
select{width:100%;padding:7px 8px;font-size:13px;font-weight:550}
#files{overflow:auto;min-height:0;flex:1;padding:0 9px 12px}
#files p{padding:10px;color:var(--muted)}
.entry{gap:7px;text-align:left;display:flex;width:100%;border:1px solid transparent;min-height:60px;padding:9px 10px;justify-content:start;margin:2px 0}
.entry[aria-current]{background:#eeefff;border-color:#d6d9ff;box-shadow:inset 3px 0 #5451ce;color:#343594}
.pathname{display:flex;flex-direction:column;flex:1;min-width:0;gap:2px}
.pathname b,.folder,.clipped,.alert .label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pathname b{font-weight:625;font-size:13.5px}
.folder,.muted,.unavailable,.folderName{color:var(--muted);font-weight:400}
.folder,.unavailable{font-size:11.5px}
.muted{font-size:12px}
.kind{color:#5354ba;margin-right:2px}.kind .icon{width:18px;height:18px}
.stats{display:inline-flex;gap:7px;font:600 12px var(--mono)}
.green,.kind.added{color:var(--green)}.red,.kind.deleted{color:var(--red)}
.flag{color:#a05c00}.flag .icon{width:15px}
.dot{border:1.5px solid #afbbcb;border-radius:50%;width:15px;height:15px;text-align:center;font:bold 12px/12px system-ui;margin-left:2px}
.dot.accepted{background:var(--green);border-color:var(--green);color:white}
.dot.rejected{background:var(--red);border-color:var(--red);color:white}
.dot.mixed{color:#6253db;border-color:transparent;font-size:16px}
#progress{border-top:1px solid var(--rule);padding:16px 19px 20px;font-size:12px}
#progress b{font-size:13px}
progress{appearance:none;width:100%;height:6px;margin:10px 0 8px;border:none;background:#e8edf5;border-radius:6px;overflow:hidden}
progress::-webkit-progress-bar{background:#e8edf5}
progress::-webkit-progress-value{background:var(--indigo)}
progress::-moz-progress-bar{background:var(--indigo)}
.overview{width:100%;margin-top:13px}
main{padding:0 clamp(14px,2vw,35px)}
.summary{min-height:53px;flex-wrap:wrap;gap:6px}
.base{font:13px var(--mono);color:#4a566c;gap:7px}
.summary button{font-size:12.5px}
.badge,.verdict{display:inline-flex;align-items:center;font-weight:600;font-size:11.5px;line-height:1.4;padding:3px 8px;border-radius:6px;text-transform:capitalize;background:#e7edf5;color:#465873}
.modified,.mixed,.review,.noted{background:#eeedff;color:#5042ae}
.blocked,.high,.failed,.rejected,.deleted{background:#ffe5e9;color:#a11e3b}
.accepted,.passed,.checked,.added,.clean{background:#d9f7e9;color:#026548}
.stale,.medium,.missing,.alert{background:#fff2d2;color:#884900}
.verdict{border:0;padding:5px 10px}
#inspector{background:white;border:1px solid var(--rule);border-radius:12px 12px 0 0;flex:none}
#inspector:empty{display:none}
.fileTop{padding:19px 21px 15px;gap:14px;flex-wrap:wrap}
.titleBlock{flex:1;min-width:180px}
.titleBlock .row{margin-top:9px;flex-wrap:wrap;gap:11px}
.path,.note,.jump{overflow-wrap:anywhere}
.path,.pathname b,.folder,.note{unicode-bidi:isolate}
.folderName{font-weight:450}
.positive,.negative{border-color:var(--rule);background:white}
.positive{color:var(--green)}.negative{color:var(--red)}
.negative:hover:not(:disabled){background:#fff0f2;border-color:#f0a5ae}
.positive:hover:not(:disabled){background:#e0f8ef;border-color:#9ad4bf}
.positive.whole,.positive.chosen{background:var(--green);color:#fff;border-color:var(--green)}
.positive.whole:hover:not(:disabled),.positive.chosen:hover:not(:disabled){background:#065e45}
.negative.chosen,.negative.chosen:hover:not(:disabled){background:var(--red);color:#fff;border-color:var(--red)}
.resultLabel{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--green);font-size:12px}
.negative.whole.chosen+.positive{background:white;color:var(--green);border-color:var(--rule)}
.toolbar{padding:0 20px 16px}
.tabs{background:#f1f3f8;border-radius:8px;padding:3px;gap:1px;flex:none}
.tabs button{padding:5px 10px;background:transparent;color:var(--muted);border-color:transparent;font-size:12.5px}
.tabs .active{background:white;color:#333a91;box-shadow:0 1px 4px #18233a26}
.alert{max-width:50%;min-width:0;border:none;padding:6px 9px;font-size:12px}
#canvas{background:white;border:1px solid var(--rule);border-top:0;overflow:auto;flex:1;min-height:0;border-radius:0 0 12px 12px;scroll-padding-top:35px}
.columns,.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.single{grid-template-columns:minmax(0,1fr)}
.columns{position:sticky;top:0;z-index:2;background:#f8f9fc;font-size:12px;font-weight:650;color:#3e4a61;border-bottom:1px solid var(--rule)}
.columns>span{padding:8px 19px}
.columns>span+span,.cell+.cell{border-left:1px solid var(--rule)}
.ref{margin-left:10px;font:11.5px var(--mono);color:var(--muted);font-weight:400}
.hunk{padding:7px 15px 7px 20px;background:#eef2fb;border-bottom:1px solid #e0e6f1;font-size:12.5px;color:#415073}
.pair+.hunk{margin-top:10px;border-top:1px solid var(--rule)}
.hunk+.pair{margin-top:6px}
.hunkTop{flex-wrap:wrap}
.range{font:12px var(--mono);color:#606e8a;margin-left:7px}
.hunk button{padding:4px 8px;font-size:12px}
.iconOnly .label{display:none}
.hunk .icon{width:15px;height:15px}
.note{background:#fff7dc;border-left:3px solid #e1ba57;padding:7px 10px;margin:6px 0;white-space:pre-wrap;max-height:140px;overflow:auto}
#inspector .note{margin:0 20px 12px;white-space:nowrap;overflow:hidden}
.cell{display:flex;align-items:stretch;min-height:26px;font:13.5px/26px var(--mono);tab-size:2;min-width:0}
.cell code{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0;flex:1;padding:0 12px 0 3px;unicode-bidi:isolate}
.cell.blank{background:repeating-linear-gradient(135deg,#fafbfc,#fafbfc 4px,#f3f5f8 4px,#f3f5f8 5px)}
.num,.op{user-select:none;color:#748298;flex:none;width:4.4em;font-size:12px;text-align:right;padding-right:9px}
.num{border-right:1px solid #e5e9f0}.op{text-align:center;width:21px;padding:0;font-size:14px}
.add{background:#e1f8ec}.remove{background:#ffe8eb}
.add .num{background:#c8f0dc;color:#12694e}.remove .num{background:#ffd5da;color:#993645}
.add .op{color:#047654}.remove .op{color:#b32240}
.call{color:#214aa9}.keyword{color:#7537ac;font-weight:550}.literal{color:#a03c11}.string{color:#076d55}.comment{color:#64748b;font-style:italic}
.ending{color:#68758b;font-size:11px;user-select:none}
.flagged .cell:last-child{box-shadow:inset -4px 0 #df9625}
.target{outline:2px solid #df9625;outline-offset:-2px}
#footer{min-height:62px;font-size:12px}
.next{flex-direction:row-reverse}.next .icon{width:14px}
.verify{color:var(--indigo)}
.shortAction{display:none}
.replayAction{color:#4541ac;background:#f0f0ff;border-color:#cfcef4}
.replayAction.protection-lost,.replayOutcome.protection-lost{background:#fff0f2;border-color:#f5b6c0;color:#a11e3b}
.replayAction.no-loss-shown,.replayOutcome.no-loss-shown{background:#e8f9f1;border-color:#a9e4c9;color:#086047}
.replayAction.inconclusive,.replayOutcome.inconclusive,.replayNotice{background:#fff5dd;border-color:#efdaa5;color:#784408}
dialog:has(.replayPanel){width:min(715px,96vw);max-height:90dvh}
.replayPanel{font-size:13.5px;overflow-wrap:anywhere}
.replayPanel p{margin:8px 0 12px}
.replayPanel h3{margin-top:17px}
.replayPanel .muted{font-size:12px}
.replayOutcome,.replayPanel .replayNotice{border:1px solid;border-radius:10px;padding:12px 15px;margin:14px 0}
.replayPanel .replayNotice{background:#fff6e3;border-color:#efd7a1;color:#754008}
.replayOutcome strong{font-size:16px;letter-spacing:-.2px}
.replayOutcome .row{gap:7px;font-size:12px;font-weight:600}
.replayOutcome .icon{width:19px;height:19px}
.replayOutcome p{margin:5px 0 0;color:var(--fg)}
.replayLinks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:0 0 14px}
.replayJump{justify-content:space-between;flex-direction:row-reverse;min-width:0;text-align:left;padding:9px 11px;color:var(--indigo)}
.replayJump .path{display:block;font:12px/1.5 var(--mono);color:#4e5d74;padding-top:2px}
.replayTable{width:100%;border:1px solid var(--rule);border-radius:9px;overflow:hidden;border-spacing:0;text-align:left;table-layout:fixed}
.replayTable th,.replayTable td{padding:7px 12px}
.replayTable thead{background:#eff2fa;color:#43546d;font-size:12px}
.replayTable th:first-child{width:25%}
.replayTable tbody th{font-size:12.5px;font-weight:600}
.replayTable tbody :is(th,td){border-top:1px solid #e5eaf1}
.replayTable :is(th,td)+:is(th,td){border-left:1px solid #e5eaf1}
.replayTable tbody tr:last-child{background:#f6f7fd}
.replayRun{display:flex;align-items:center;flex-wrap:wrap;gap:5px 7px}
.replayRun+.replayRun{margin-top:4px}
.replayRun .badge{min-width:65px;justify-content:center;text-transform:none}
.replaySetup{border-top:1px solid var(--rule);margin-top:14px}
.replaySetup summary{font-size:14px;color:#3e3b9c}
.replayPick{display:grid;grid-template-columns:85px minmax(0,1fr);align-items:center;gap:5px;font-weight:600;margin:9px 0}
.replayPick select{overflow:hidden;text-overflow:ellipsis;min-width:0}
.replaySteps .row{flex-wrap:wrap}
.replayImport{border-top:1px solid var(--rule);padding-top:15px;gap:12px}
.replayImport button{flex:none}
@media(max-width:1280px){#footer .tip{display:none}}
.command{white-space:pre-wrap;overflow-wrap:anywhere;user-select:all}
.instructions{padding:13px 0}.instructions summary{font-weight:650;cursor:pointer}
.trial{padding:8px 0;border-bottom:1px solid var(--rule)}.trialName{text-transform:capitalize}
.unresolved{color:#874f00;background:#fef1d4}
.empty{text-align:center;margin:70px auto;color:#556680;padding:0 15px}
.empty>.icon{height:36px;width:36px;margin-bottom:12px}
.empty h2{color:var(--fg);margin-bottom:9px}.empty button{margin:12px auto}
dialog{width:min(570px,95vw);max-height:84dvh;color:var(--fg);border:0;border-radius:16px;box-shadow:0 22px 60px #111a3340;padding:22px 25px}
dialog::backdrop{background:#14213877}
dialog h2{font-size:20px}
dialog p{margin:12px 0;color:#485870}
#closeDialog,#closeList{border:none;font-size:22px;line-height:1;padding:4px 8px}
textarea{width:100%;padding:12px;margin-bottom:14px;min-height:160px;resize:vertical}
.reviewItem{border-top:1px solid var(--rule);padding:13px 0}
.reviewItem p{margin:6px 0;font-size:13px}
#dialogBody>.row{margin-bottom:12px}
dialog:has(.agentPanel){width:min(625px,96vw);max-height:92dvh}
.agentPanel{overflow-wrap:anywhere;font-size:13px}
.agentPanel p{margin:0}
.agentPanel p.muted,.agentPanel .agentFeedback{font-size:12.5px}
.agentPanel .agentIntro{margin:7px 0 15px}
.agentStep{display:grid;grid-template-columns:minmax(0,1fr);gap:9px}
.agentStep+.agentStep{margin-top:17px;padding-top:16px;border-top:1px solid var(--rule)}
.agentStep h3{margin:0;display:flex;align-items:center;gap:9px;font-size:15px}
.agentStep h3 span{display:inline-grid;place-items:center;width:23px;height:23px;border-radius:50%;font-size:12px;color:var(--indigo);background:#ececff}
.agentStep select{min-width:0;text-overflow:ellipsis;background:#f8f9fc}
.agentOpt,.agentBar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.agentOpt{font-weight:600;cursor:pointer;width:fit-content}
.agentOpt input{margin:0;width:16px;height:16px;accent-color:var(--indigo)}
.agentOpt+p{margin-top:-5px}
.agentPanel .agentWarning{border-radius:7px;background:#fff5dd;color:#754008;padding:7px 10px;font-size:12.5px}
#agentRange{margin-right:auto;color:#415073;font-weight:600}
#agentPrevious,#agentNext{font-size:12px;padding:5px 9px}
.agentDetails summary{cursor:pointer;color:var(--indigo);font-weight:600}
.agentPanel textarea{display:block;font:12.5px/1.45 var(--mono);margin:0;min-height:92px;padding:10px;resize:vertical;overflow-wrap:anywhere}
#agentPreview{margin-top:8px;background:#f5f7fb;min-height:145px}
.agentPanel textarea[aria-invalid=true]{border-color:#cd7185}
.agentPanel .agentFeedback{color:var(--green);font-weight:550}
.agentPanel .agentFeedback.red{color:var(--red)}
.agentFeedback:empty{display:none}
.agentBar .ghost{color:var(--indigo);margin-left:auto}
.jump{border:none;text-align:left;justify-content:start;color:#393999;padding:6px 3px;display:flex;width:100%}
.patch{background:#142138;color:#f2f7ff;max-height:38vh;font:13px/1.5 var(--mono);overflow:auto;border-radius:8px;padding:14px}
#toast{position:fixed;bottom:65px;left:50%;transform:translateX(-50%);background:#17253f;color:#fff;max-width:90%;width:max-content;overflow-wrap:anywhere;box-shadow:0 8px 28px #10213830;padding:11px 18px;border-radius:10px;z-index:10}
.mobile{display:none}
@media(max-width:1040px){
  .tip{display:none}#footer{flex-wrap:wrap}
  .fileTop{padding:14px 15px}.toolbar{padding:0 14px 14px}.actions{gap:4px}
  .cell{font-size:12px;line-height:23px;min-height:23px}.num{width:3.5em;font-size:11px;padding-right:6px}
  .range{display:none}.base{font-size:11px}.summary{gap:3px}.summary button{padding:6px}
  .fileTop .actions{flex-wrap:wrap}.tabs button{padding:5px 7px}
  .compact .label{display:none}.hunk{padding:6px 10px}
}
@media(max-width:760px){
  .workspace{display:flex}.mobile{display:flex}
  header{padding:10px 12px;gap:6px}.brand{font-size:15px;gap:6px;line-height:1.1}
  .brand svg{width:24px;height:24px;flex:none}.environment,.base,.tip,.tabs .icon{display:none}
  header button{padding:7px}.summary{min-height:45px;font-size:11px}.summary button{font-size:11px;padding:5px;gap:4px}
  main{width:100%;padding:0 9px}
  aside{display:none;position:fixed;inset:0 auto 0 0;width:min(90vw,360px);z-index:5;box-shadow:0 0 0 100vw #12203766}
  aside.open{display:flex}
  .fileTop{gap:9px;padding:11px 12px}.titleBlock{min-width:100%}h1{font-size:17px}.titleBlock .row{margin-top:6px}
  .toolbar{padding:0 10px 10px;gap:4px;flex-wrap:wrap}.toolbar button{font-size:11.5px;gap:4px}
  .fileTop button{font-size:12px;padding:6px 9px}.fileTop .actions{width:100%;justify-content:end}
  .fileTop .actions>:first-child{margin-right:auto}.fileTop .compact .label{display:inline}
  .columns>span{padding:6px 9px}.ref{font-size:10px;margin-left:5px}
  .hunkTop{gap:4px;font-size:11px}.hunk button{padding:5px;font-size:11.5px;gap:3px}
  .hunk .badge{display:none}.hunk{padding:6px}.alert{max-width:100%;padding:4px 7px}
  .cell{font-size:12px;line-height:21px;min-height:21px}.cell code{padding-right:5px}
  .num{font-size:10px;width:3em;padding-right:4px}.op{width:14px;font-size:11px}
  .pair:not(.single) .cell{font-size:11px}.pair:not(.single) .num{width:2.6em}
  #footer{min-height:50px;gap:4px}#footer button{padding:6px 8px;font-size:12px}
  dialog{padding:16px}
}
@media(max-width:560px){
  header .agentAction .label{display:none}
  header .agentAction .shortAction{display:inline}
  .agentBar .ghost{margin-left:0}
  #footer{padding:6px 0;align-content:center}
  #footer .verifyAction .label,#footer .next .icon,#footer .verifyAction .icon{display:none}
  #footer .shortAction{display:inline}
  #footer .pageNav{width:100%;justify-content:center}
  .replayLinks{grid-template-columns:1fr;gap:6px}
  .replayJump{padding:8px 9px}
  .replayOutcome,.replayPanel .replayNotice{padding:9px 10px}
  .replayOutcome .row{flex-wrap:wrap;gap:5px}
  .replayOutcome strong{font-size:14px}
  .replayTable thead th,.replayTable tbody th,.replayTable td{font-size:11.5px;padding:6px}
  .replayRun{gap:2px}.replayRun .muted{font-size:11px}
  .replayPick{grid-template-columns:minmax(0,1fr)}
  .replayImport{flex-wrap:wrap;gap:5px}
}
@media(max-width:420px){
  header .agentAction .icon{display:none}
  header{padding-inline:8px}.brand{font-size:14px}
  #headerActions button{padding-inline:6px}
  .agentBar{gap:6px}
  #agentPrevious,#agentNext{padding:6px}
  #agentPrevious .icon,#agentNext .icon{display:none}
  .agentStep{gap:8px}.agentOpt{font-size:12.5px}
}
@media(max-width:380px){#footer .replayAction .icon{display:none}#footer button{padding:6px}}
@media(max-height:560px){.panelTop{padding:6px 15px}.search{margin:3px 0}#progress{padding:6px 15px}main{overflow:auto;display:block}#canvas{min-height:220px;overflow:visible}}
`;
