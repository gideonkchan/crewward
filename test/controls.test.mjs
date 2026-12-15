import assert from 'node:assert/strict';
import test from 'node:test';
import {mount} from '../site/interactions.mjs';

test('controls update the decision, operational owner, visibility warning and reset', () => {
  const makeRow = (workflow, owner, status, decision=false) => {
    const route={textContent:''};
    return {dataset:{workflow,owner,status,awayOwner:'On-duty lead'}, route,
      querySelector:s=>s==='[data-route]'?route:s==='time'?{dateTime:'2026-12-15T11:00:00Z'}:s==='.state'?{textContent:status}:null,
      querySelectorAll:()=>[{textContent:'Review release B'}],hasAttribute:k=>k==='data-decision'&&decision};
  };
  const decision=makeRow('Preview release','QA operator','Needs attention',true);
  const failure=makeRow('Preview release','QA operator','Needs attention');
  const unknown=makeRow('Research queue','Research lead','Visibility gap');
  const verified=makeRow('Preview release','QA operator','Done with proof');
  const handlers={};
  const register = event => ({addEventListener(_,fn){(handlers[event]??=[]).push(fn);}});
  const fire = event => handlers[event]?.forEach(fn=>fn());
  const ids={
    'filter-workflow':{value:''},'filter-owner':{value:'',length:1,append(){}},
    'filter-status':{value:''},'away-mode':{},'away-note':{},'filter-empty':{},'filter-count':{},
    'clear-filters':register('reset'),
    'download-handoff':register('download'),'handoff-panel':{hidden:true},
    'handoff-text':{focus(){this.focused=true;},select(){this.selected=true;}},
    'select-handoff':register('select'),'prepare-handoff':{...register('prepare'),setAttribute(){}}

  };
  for (const [id, rows] of Object.entries({decisions:[decision],attention:[failure,unknown],proof:[verified],other:[]})) {
    ids[id]={id,querySelector:()=>rows.find(row=>!row.hidden),querySelectorAll:()=>rows.filter(row=>!row.hidden)};
  }
  const doc={getElementById:id=>ids[id],createElement:()=>({}), defaultView:{self:{},top:{}},
    querySelector:s=>s==='[data-controls]'?register('change'):s==='.snapshot time'?{dateTime:'2026-12-15T12:00:00Z'}:null,
    querySelectorAll:()=>[decision,failure,unknown,verified]};
  mount(doc);
  assert.equal(failure.route.textContent,'QA operator');
  assert.equal(unknown.route.textContent,'Research lead');
  assert.equal(ids['filter-count'].textContent,'Showing 3 runs and 1 founder decision.');
  ids['away-mode'].checked=true; fire('change');
  assert.equal(unknown.route.textContent,'On-duty lead');
  assert.equal(decision.hidden,false);
  assert.equal(unknown.hidden,false);
  assert.equal(verified.hidden,true);
  ids['filter-workflow'].value='Research queue'; fire('change');
  assert.equal(ids.decisions.hidden,true);
  assert.equal(ids['filter-count'].textContent,'Showing 1 run and 0 founder decisions.');
  fire('prepare');
  assert.equal(ids['handoff-panel'].hidden,false);
  assert.equal(ids['download-handoff'].hidden,true,'embedded preview offers copyable text instead');
  assert.match(ids['handoff-text'].value,/Research queue .*Next: On-duty lead/);
  assert.doesNotMatch(ids['handoff-text'].value,/Review release B/);
  fire('select');
  assert.equal(ids['handoff-text'].selected,true);
  ids['filter-status'].value='Done with proof'; fire('change');
  assert.equal(ids['filter-empty'].hidden,false);
  assert.doesNotMatch(ids['handoff-text'].value,/Research queue/,'open handoff follows the current filters');
  fire('reset');
  assert.equal(unknown.route.textContent,'Research lead');
  assert.equal(ids['filter-empty'].hidden,true);
  assert.equal(verified.hidden,false);
});
