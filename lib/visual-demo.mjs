// Two small local checkout pages. Every displayed result comes from Chromium.
export function checkoutPage(after) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Field Notes · Your bag</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#eeeae3;color:#233631;font:17px/1.48 Arial,sans-serif}
main{max-width:1040px;margin:auto;padding:45px 25px}header{border-bottom:1px solid #c7c2b8;display:flex;justify-content:space-between;align-items:center;padding-bottom:22px}
.logo{font:700 32px Georgia,serif;letter-spacing:-1.6px}.logo span{color:#bf4828}
small{font-size:13px;letter-spacing:1.7px;font-weight:bold;text-transform:uppercase}
section{display:grid;grid-template-columns:1.2fr 1fr;gap:60px;margin-top:58px}article{background:#fffdf9;border-radius:22px;padding:32px;box-shadow:0 5px 25px #37260c09}
h1{font:normal 48px/1 Georgia,serif;margin:0 0 26px;letter-spacing:-1.5px}
.item{display:flex;gap:22px;align-items:center}h2{margin:0 0 4px;font:normal 28px Georgia,serif}p{margin:5px 0;color:#656c61}
svg{width:42%;border-radius:16px;background:#ded9d0}b,output{font-variant-numeric:tabular-nums}
.row{display:flex;align-items:center;justify-content:space-between;padding:6px 0}
.total{border-top:1px solid #dcd8cf;padding:18px 0;font-size:24px;margin-top:16px}
button{border:0;padding:13px 16px;border-radius:10px;font:inherit;font-weight:600;cursor:pointer;background:#204f44;color:white}
#apply{background:#e6f1e7;color:#205140;width:100%;margin:20px 0 8px}
#pay{width:100%;font-size:19px;padding:15px}#status{color:#42694f;min-height:26px;font-size:15px;text-align:center}
@media(max-width:720px){main{padding:20px}header{padding-bottom:15px}.logo{font-size:25px}h1{font-size:35px;margin-bottom:18px}
section{display:block;margin-top:28px}.item{margin-bottom:24px}article{padding:22px}h2{font-size:22px}#pay{${after?'width:calc(100% + 94px);':''}}}
</style>
<main><header><div class="logo">Field<span>notes.</span></div><small>01 / Bag</small></header>
<section><div><h1>Your bag</h1>
<div class="item"><svg viewBox="0 0 200 200" aria-label="Olive notebook">
<defs><linearGradient id="paper" x2=".75" y2="1"><stop stop-color="#538068"/><stop offset="1" stop-color="#25483e"/></linearGradient></defs>
<g transform="rotate(-13 100 100)"><rect x="47" y="27" width="114" height="157" rx="6" fill="#bcb9ae"/>
<rect x="46" y="24" width="110" height="154" rx="6" fill="#fff6e8" stroke="#394e3d" stroke-width="3"/>
<rect x="42" y="20" width="112" height="153" rx="6" fill="url(#paper)"/>
<path d="M51 21V172" stroke="#193329" opacity=".65" stroke-width="2"/>
<path d="M136 20V174" stroke="#192f2c" stroke-width="6"/><path d="M77 71L92 47 107 71M94 71L105 55 116 71" fill="none" stroke="#efdbaf" stroke-width="2"/>
<text x="68" y="92" fill="#efdbaf" font-size="11" font-family="Georgia">FIELD LOG</text></g></svg>
<div><h2>Trail journal</h2><p>Pine · 192 pages</p><p>Quantity 1</p><b>$36.00</b></div></div>
</div><article><h2>Order summary</h2><div class="row">Subtotal<b>$36.00</b></div>
<div class="row">Shipping<b>Free</b></div>
<button id="apply">Apply SAVE3</button><div id="status" role="status"></div>
<div class="row total">Total<output id="total">$36.00</output></div>
<button id="pay">Continue to checkout →</button></article></section></main>
<script>
document.getElementById('apply').onclick = function () {
  this.textContent = '✓ SAVE3 applied';
  this.disabled = true;
  document.getElementById('status').textContent = 'You saved $3.00';
  const discount = ${after ? 0 : 3};
  document.getElementById('total').textContent = '$' + (36 - discount).toFixed(2);
};
</script></html>`;
}
