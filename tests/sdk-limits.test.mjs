import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

test('两个独立算法启动器各限一个逻辑核；超额内存和额外进程均被系统拒绝',()=>{
  const root=fileURLToPath(new URL('../',import.meta.url));
  const bundled=join(root,'runtime','python','python.exe');
  const python=process.env.ARENA_PYTHON || (process.platform==='win32' ? (existsSync(bundled) ? bundled : 'python') : 'python3');
  const run=args=>spawnSync(python,['-B',join(root,'scripts','limited-bot.py'),...args],
    {cwd:root,windowsHide:true,encoding:'utf8',timeout:8000});
  const first=run(['--check']), second=run(['--check']);
  assert.equal(first.status,0,first.stderr);
  assert.equal(second.status,0,second.stderr);
  assert.match(first.stdout,/CPU=\d+ logicalProcessors=1 memoryBytes=536870912 processes=1/);
  assert.equal(first.stdout,second.stdout);
  const probe=run([join(root,'tests','sdk_resource_probe.py')]);
  assert.equal(probe.status,0,probe.stderr);
  assert.deepEqual(JSON.parse(probe.stdout),{logicalProcessors:1,denied513MiB:true,deniedExtraProcess:true});
});
