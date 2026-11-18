// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { recentExams } from '../src/client/local.js';
it('validates saved shortcuts and keeps only the supported name and editing link',()=>{
  const editPath=`/exam/550e8400-e29b-41d4-a716-446655440000#${'x'.repeat(43)}`;
  localStorage.setItem('examsync:recent',JSON.stringify([{name:'Klausur',editPath,unused:'discarded'},null,{name:'broken'}]));
  expect(recentExams()).toEqual([{name:'Klausur',editPath}]);
  expect(localStorage.getItem('examsync:recent')).not.toContain('unused');localStorage.clear();
});
