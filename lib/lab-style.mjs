export const labStyle = `
*{box-sizing:border-box}html{color-scheme:dark;--ink:#f0f5ff;--dim:#a0afc6;--mint:#50ebbf;--bad:#ff927f;--line:#2b394e;--surface:#142035}
body{margin:0;background:#0b1322;color:var(--ink);font:16px/1.5 "Segoe UI",system-ui,sans-serif;min-height:100vh}
header{border-bottom:1px solid var(--line);background:#0d1728}
.wrap,main{width:min(1160px,92vw);margin:auto}
.wrap,.row,nav,.brand,.actions,.stat,.flex{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.wrap,.row,.stat{justify-content:space-between}
.wrap{min-height:78px;padding:12px 0}.brand{font-weight:700;font-size:19px;letter-spacing:-.5px}
.logo{background:var(--mint);color:#071f20;border-radius:11px;font:bold 22px/38px Consolas,monospace;width:38px;text-align:center}
button{font:inherit;font-weight:600;color:inherit;cursor:pointer;border:1px solid #41536b;background:#1a2941;border-radius:9px;padding:10px 16px;transition:background .14s}
button:hover{background:#314663}button:focus-visible{outline:3px solid #fbd576;outline-offset:3px}
button.primary,button[aria-pressed=true]{color:#081d22;background:var(--mint);border-color:var(--mint)}
nav{gap:5px;background:#091222;border:1px solid var(--line);padding:4px;border-radius:12px}
nav button{background:none;border:1px solid transparent;font-size:14px;color:var(--dim);padding:8px 15px}
nav button[aria-pressed=true]{color:var(--mint);background:#1b3740;border-color:#245553}
.meta,.eyebrow,.pill,.number{font:600 12px/1.5 Consolas,"Courier New",monospace;letter-spacing:1.45px;text-transform:uppercase}
.eyebrow{color:var(--mint);margin:0 0 9px}.meta{color:var(--dim);font-size:11px}
main{padding:38px 0 16px}
h1,h2,h3,p{margin:0;overflow-wrap:anywhere}
h1{font-size:clamp(32px,4.2vw,55px);line-height:1.1;letter-spacing:-.045em;font-weight:660;margin-bottom:12px}
h2{font-size:23px;letter-spacing:-.5px;line-height:1.28}h3{font-size:18px}
p,.hint{color:var(--dim)}.lead{font-size:18px;max-width:880px}
.green{color:var(--mint)}.red{color:var(--bad)}.amber{color:#ffd687}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:24px;margin-top:20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(234px,100%),1fr));gap:14px;margin:24px 0 0}
.tile{border:1px solid #364760;border-radius:15px;background:var(--surface);min-width:0;overflow:hidden}
.tile .top,.tile .bottom{padding:18px 20px}
.top{border-bottom:1px solid var(--line)}
.tile .bottom{background:#111e32;min-height:122px}
.tile.lost{border-color:#b56963}.lost .bottom{background:#30212c}.lost .top{border-color:#68414a}
.pill{display:inline-flex;align-items:center;gap:6px;border-radius:6px;padding:4px 8px;letter-spacing:.7px;font-size:11px}
.pill.green{background:#163c3b}.pill.red{background:#542e37}.pill.amber{background:#493c2c}
.top p{margin-top:5px;font-size:14px}
.score{font-size:44px;font-weight:660;line-height:1.12;letter-spacing:-1px}
.small{font-size:14px;font-weight:500;letter-spacing:0}.bottom .flex{align-items:baseline;gap:8px}
.track{height:5px;border-radius:6px;background:#314258;position:relative;margin:13px 0}
.track i{position:absolute;inset:0 auto 0 0;border-radius:6px;background:currentColor}
.tags{font:13px/1.5 Consolas,monospace;color:#b5c6d9;overflow-wrap:anywhere}
.question,.verdict{margin-top:22px;display:grid;gap:16px}
.verdict{border-color:#3c516b;background:linear-gradient(110deg,#1b2b42,#101d31);grid-template-columns:1fr 1fr;gap:25px}
.verdict>div+div{border-left:1px solid #364962;padding-left:26px}
.verdict p{margin:6px 0 0}.verdict .eyebrow{margin:0 0 6px}
.choices{display:flex;gap:10px;flex-wrap:wrap}
footer{padding:14px 0 28px;font-size:14px}
.actions button{font-size:14px;padding:8px 13px;background:transparent;border-color:#35455c}
.actions button:hover{background:#1b3047}
button.link{color:var(--mint);background:none;border-color:transparent;padding:7px 4px}
.inspector{display:grid;grid-template-columns:minmax(235px,32%) minmax(0,1fr);gap:20px}
.caseList{max-height:308px;overflow-y:auto;padding:4px;scrollbar-width:thin}
.caseList button{display:flex;width:100%;justify-content:space-between;text-align:left;background:none;border-color:transparent;padding:7px 10px;font-size:14px;gap:6px;align-items:center;overflow-wrap:anywhere}
.caseList button[aria-pressed=true]{color:var(--mint);background:#173944;border:1px solid #367065}
pre,code{font:14px/1.5 Consolas,monospace;overflow-wrap:anywhere;white-space:pre-wrap}
pre{background:#0a1526;padding:12px 15px;border-radius:10px;margin:10px 0}
strong{color:var(--ink)}.outputs{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:12px;margin-top:16px}
.outputs>div{border-left:2px solid currentColor;padding-left:12px;min-width:0;overflow-wrap:anywhere}
.outputs code{display:block;font-size:19px;max-height:130px;overflow:auto}
details{margin-top:18px}summary{cursor:pointer;font-weight:600}details p{margin-top:8px}
@media(max-width:850px){.wrap>.meta{display:none}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.verdict,.inspector{grid-template-columns:1fr}.verdict>div+div{padding:14px 0 0;border-left:none;border-top:1px solid var(--line)}.caseList{max-height:165px}}
@media(max-width:540px){main{padding-top:24px}.panel{padding:16px}.grid{gap:8px}.tile .top,.tile .bottom{padding:12px}.tile .stat{gap:5px}.score{font-size:32px}h3{font-size:16px}.lead{font-size:16px}nav{width:100%}nav button{flex:1;padding:8px 4px}.tags{font-size:12px}.meta{font-size:10px}.pill{font-size:10px}.wrap{gap:10px}.bottom .flex{display:block}.small{display:block;font-size:12px}.actions{gap:6px}.actions button{font-size:12px}.row{gap:10px}}
`;
