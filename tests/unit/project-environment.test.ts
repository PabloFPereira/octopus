import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectEnvironment } from '../../packages/security';
test('CLI de projeto não herda caminhos de outro repositório nem o modo Node do Electron',() => {
  const original = { GIT_DIR:'another/.git',git_work_tree:'another',GIT_INDEX_FILE:'another/index',GIT_COMMON_DIR:'another',GIT_OBJECT_DIRECTORY:'another/objects',ELECTRON_RUN_AS_NODE:'1',PATH:'preserved',HOME:'preserved',CUSTOM:'preserved' };
  const env = projectEnvironment(original);
  assert.deepEqual(env,{PATH:'preserved',HOME:'preserved',CUSTOM:'preserved'});
  assert.equal(original.GIT_DIR,'another/.git');
});
