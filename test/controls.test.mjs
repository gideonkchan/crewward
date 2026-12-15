import assert from 'node:assert/strict';
import test from 'node:test';
import {mount} from '../site/interactions.mjs';

test('controls update the decision, operational owner, visibility warning and reset', () => {
  const makeRow = (workflow, owner, status, decision=false) => {
    const route={textContent:''};
    return {dataset:{workflow,owner,status,awayOwner:'On-duty lead'}, route,
      querySelector:s=>s==='[data-route]'?route:null,hasAttribute:k=>k==='data-decision'&&decision};
  };
  const decision=makeRow('Preview release','QA operator','Needs attention',true);
  const failure=makeRow('Preview release','QA operator','Needs attention');
  const unknown=makeRow('Research queue','Research lead','Visibility gap');
  const verified=makeRow('Preview release','QA operator','Done with proof');
  const controls={};
  const ids={
    'filter-workflow':{value:''},'filter-owner':{value:'',length:1,append(){}},
    'filter-status':{value:''},'away-mode':{},'away-note':{},'filter-empty':{},'filter-count':{},
    'clear-filters':{addEventListener(_,fn){controls.reset=fn;}},
    'download-handoff':{addEventListener(){}}
  };
  for (const [id, rows] of Object.entries({decisions:[decision],attention:[failure,unknown],proof:[verified],other:[]})) {
    ids[id]={id,querySelector:()=>rows.find(row=>!row.hidden)};
  }
  const doc={getElementById:id=>ids[id],createElement:()=>({}),
    querySelector:s=>s==='[data-controls]'?{addEventListener(_,fn){controls.change=fn;}}:null,
    querySelectorAll:()=>[decision,failure,unknown,verified]};
  mount(doc);
  assert.equal(failure.route.textContent,'QA operator');
  assert.equal(unknown.route.textContent,'Research lead');
  assert.equal(ids['filter-count'].textContent,'Showing 3 runs and 1 founder decision.');
  ids['away-mode'].checked=true; controls.change();
  assert.equal(unknown.route.textContent,'On-duty lead');
  assert.equal(decision.hidden,false);
  assert.equal(unknown.hidden,false);
  assert.equal(verified.hidden,true);
  ids['filter-workflow'].value='Research queue'; controls.change();
  assert.equal(ids.decisions.hidden,true);
  assert.equal(ids['filter-count'].textContent,'Showing 1 run and 0 founder decisions.');
  ids['filter-status'].value='Done with proof'; controls.change();
  assert.equal(ids['filter-empty'].hidden,false);
  controls.reset();
  assert.equal(unknown.route.textContent,'Research lead');
  assert.equal(ids['filter-empty'].hidden,true);
  assert.equal(verified.hidden,false);
});
