import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

test('Docker server/shared runtime closure loads without viewer sources or node_modules', async t => {
  const root = new URL('../../', import.meta.url);
  const stage = join(process.cwd(), `.runtime-dependencies-${randomUUID()}`);
  await mkdir(stage);
  t.after(() => rm(stage, { recursive: true, force: true }));
  for (const path of ['package.json', 'server', 'shared']) {
    await cp(new URL(path, root), join(stage, path), { recursive: true });
  }
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { createAppServer } from './server/index.js';
    import { migrateProject, validateProject } from './shared/project-document.js';
    const map = { grid: { step: 1, heightsCm: [[0, 10], [20, 30]] } };
    const project = migrateProject({ version: 1, walls: [], rooms: [], surfaces: [], terrainConfig: map });
    validateProject(project);
    assert.throws(() => validateProject({ ...project, layout: {
      ...project.layout, terrainConfig: { grid: { step: 0, heightsCm: [[0, 0], [0, 0]] } }
    }}));
    const server = createAppServer({ dataDir: './synthetic-data' });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/projects');
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).projects, []);
    } finally { await new Promise(resolve => server.close(resolve)); }
  `], { cwd: stage, encoding: 'utf8', timeout: 20000 });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  const dockerfile = await readFile(new URL('Dockerfile', root), 'utf8');
  assert.match(dockerfile, /COPY --from=builder \/app\/shared \.\/shared/);
  const ignore = await readFile(new URL('.dockerignore', root), 'utf8');
  assert.match(ignore, /^!shared\/\*\*$/m);
});
