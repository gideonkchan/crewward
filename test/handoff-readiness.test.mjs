import test from 'node:test';
import assert from 'node:assert/strict';
import {recordedRecipientReadiness} from '../site/handoff-readiness.mjs';

test('recipient readiness exact label returns only recorded provider/categories and fails closed',()=>{
 const roles=new Map([[1,{name:'Reviewer',provider:'Claude',availability:'manual-available',team:'secret',managerId:5}]]);
 assert.deepEqual(recordedRecipientReadiness(roles,'Reviewer'),{provider:'Claude',availability:'manual-available'});
 for(const name of ['reviewer',' Reviewer','Reviewer ','Other',''])assert.equal(recordedRecipientReadiness(roles,name),null);
 roles.set(2,{name:'Reviewer',provider:'Other',availability:'unknown'});assert.equal(recordedRecipientReadiness(roles,'Reviewer'),null);
 roles.delete(2);roles.set(1,{name:'Reviewer',provider:'Claude',availability:'live'});assert.equal(recordedRecipientReadiness(roles,'Reviewer'),null);
});
