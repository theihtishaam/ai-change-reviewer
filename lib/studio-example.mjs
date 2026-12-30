import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inspectDashboard } from './review.mjs';
import { recordChanges } from './activity.mjs';
import { capture } from './timeline.mjs';

// Entirely local. Never invoke an installed agent during the exercise.
export function studioExample() {
  const parent=realpathSync.native(tmpdir()),dir=mkdtempSync(join(parent,'acr-studio-'));
  const cleanup=()=>{
    if(dirname(dir)===parent&&realpathSync.native(dir)===dir) rmSync(dir,{recursive:true,maxRetries:3});
  };
  try {
    const root=join(dir,'checkout'),storage=join(dir,'history');
    mkdirSync(root);
    const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k))),
      GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(dir,'empty')};
    const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','commit.gpgSign=false',
      '-c','user.name=Checkout team','-c','user.email=example@example.invalid',...args],{env,cwd:root,windowsHide:true});
    git('init','-q','--template=');
    git('config','core.autocrlf','false');
    const write=(p,text)=>writeFileSync(join(root,p),text);
    const options={root,storage,trustEdits:true,enableRestore:true,demo:true,argv:[process.execPath,'--test','--test-reporter=tap','checkout.test.mjs']};
    write('checkout.mjs',[
      'export function total(order) {',
      '  const { price, coupon, eligible } = order;',
      '  const discount = coupon;',
      '  return Math.max(0, price - discount);',
      '}','',
    ].join('\n'));
    write('receipt.mjs',"export const receipt = cents => '$' + (cents / 100).toFixed(2);\n");
    write('checkout.test.mjs',[
      "import test from 'node:test';","import assert from 'node:assert/strict';",
      "import { total } from './checkout.mjs';","import { receipt } from './receipt.mjs';",
      "test('Valid coupons reduce the price', () => {",
      '  assert.equal(total({ price: 3600, coupon: 300, eligible: true }), 3300);','});',
      "test('Ineligible orders keep their price', () => {",
      '  assert.equal(total({ price: 3600, coupon: 300, eligible: false }), 3600);','});',
      "test('Receipts show cents as dollars', () => assert.equal(receipt(3300), '$33.00'));",'',
    ].join('\n'));
    git('add','--all');git('commit','-qm','Checkout requirements');
    const state=()=>inspectDashboard(root,'HEAD');
    let last=state();
    const step=agent=>{
      const after=state();capture(root,after,options);
      recordChanges(root,options,last,after,agent,'demo');last=after;
    };
    write('checkout.mjs',[
      'export function total(order) {',
      '  const { price, coupon, eligible } = order;',
      '  const discount = eligible ? coupon : 0;',
      '  return Math.max(0, price - discount);',
      '}','',
    ].join('\n'));
    step('Example A');
    write('receipt.mjs',"export const receipt = cents => '$' + cents.toFixed(2);\n");
    write('notes.md','# Receipt formatting\n\nCheck the total in the receipt preview.\n');
    step('Example B');
    return {options,cleanup};
  } catch(e) { cleanup();throw e; }
}
