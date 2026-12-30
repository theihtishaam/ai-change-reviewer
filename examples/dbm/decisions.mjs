import assert from 'node:assert/strict';
import { reviewState } from '../../lib/dashboard-state.mjs';
import { inspectDashboard } from '../../lib/review.mjs';

// Use the real dashboard's hunk boundaries and snapshot fingerprint.
const report = inspectDashboard();
assert.deepEqual(report.files.map(file => [file.path, file.test, file.hunks.map(h => h.id)]), [
  ['check_test.py', true, ['f1h1']],
  ['produce.py', false, ['f2h1', 'f2h2']],
]);
const review = reviewState(report);
review.decide('f2h1', 'accepted');
review.decide('f2h2', 'rejected');
review.decide('f1h1', 'rejected');
process.stdout.write(review.exportJSON());
