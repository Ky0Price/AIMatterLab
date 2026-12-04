import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {ObservedRead} from '../../frontend/api/observed-read.mjs';
import {compileFixtureComponent} from '../helpers/frontend-component-loader.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const turn = () => new Promise(resolve => setImmediate(resolve));

test('a retired queued observation does not dispatch between disconnect, reconnect and disposal', async () => {
  await checkGenerated(async ({index, integer}) => {
    const values = [], times = [], timers = new Set();
    const stamp = integer(1, 1000);
    const reader = new ObservedRead(() => {
      values.push(values.length);
      return 'fresh observation';
    }, state => { if (state.observedAt !== null) times.push(state.observedAt); }, {
      now: () => stamp, schedule: fn => { timers.add(fn); return fn; }, unschedule: fn => timers.delete(fn),
    });
    try {
      reader.setConnected(true);
      const queued = reader.refresh();
      assert.equal(values.length, 0);
      const change = index % 3;
      if (change === 0) reader.dispose();
      else reader.setConnected(false);
      if (change === 2) reader.setConnected(true);
      await queued;
      await turn();
      assert.equal(values.length, change === 2 ? 1 : 0);
      assert.equal(reader.state.value, change === 2 ? 'fresh observation' : null);
      assert.ok(times.every(time => time === stamp));
      assert.equal(timers.size, change === 2 ? 1 : 0);
    } finally { reader.dispose(); }
  });
});

const pdfSource = fs.readFileSync(new URL('../../frontend/features/conversations/read-pdf-text.ts', import.meta.url), 'utf8');
const pdfCompiled = compileFixtureComponent(pdfSource, 'read-pdf-text.ts');

test('PDF startup and parser failures release exactly the local resources already acquired', async () => {
  await checkGenerated(async ({index, string}) => {
    const where = index % 5;
    const fault = Error('fixture-' + string('abcdef0123', 5, 12));
    const memo = {ports:0, terminated:0, workers:0, workerDisposals:0, tasks:0, taskDisposals:0};
    class Port {
      constructor() { if (where === 0) throw fault; memo.ports++; }
      addEventListener() {}
      terminate() { memo.terminated++; }
    }
    class ChatFileReadError extends Error {}
    const PDFWorker = {create() {
      if (where === 1) throw fault;
      memo.workers++;
      return {destroy() { memo.workerDisposals++; if (where === 4) throw fault; }};
    }};
    function getDocument() {
      if (where === 2) throw fault;
      memo.tasks++;
      return {promise: Promise.reject(fault), destroy() { memo.taskDisposals++; return Promise.resolve(); }};
    }
    const module = {exports: {}};
    new Function('require', 'module', 'exports', 'Worker', pdfCompiled)(name => {
      if (name === 'pdfjs-dist') return {PDFWorker, getDocument, VerbosityLevel: {ERRORS:0}};
      if (name.includes('pdf.worker')) return 'fixture';
      if (name === './chat-file-text') return {ChatFileReadError};
      throw Error(name);
    }, module, module.exports, Port);
    const read = module.exports.readPdfText(new Uint8Array([0x25,0x50]));
    await assert.rejects(read, Error);
    assert.deepEqual(memo, {ports:+(where>=1), terminated:+(where>=1), workers:+(where>=2),
      workerDisposals:+(where>=2), tasks:+(where>=3), taskDisposals:+(where>=3)});
    await assert.rejects(read, ChatFileReadError);
  });
});
