// The start-up splash's own script (electron/splash/splash.js) with a stand-in for its page and a
// clock that the test moves: the question, the download and the ways out of it.
//   node test/splash-page.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splashPage } from './fake/splash.ts';

function splash() {
  const answers: unknown[] = [];
  let tell: (ev: unknown, m: object) => void = () => {};
  let asks = 0;
  const page = splashPage({
    on: (_channel, fn) => { tell = fn; },
    send: (channel, answer) => {
      if (channel === 'kzds:splashAsks') asks++;
      else if (channel === 'kzds:splashChoice') answers.push(answer);
      else if (channel === 'kzds:splashDone') answers.push('done');
    },
  });
  const s = {
    ...page,
    /** What the program heard from it. */
    answers,
    /** How often it said that a question stands on it. */
    asks: () => asks,
    say: (kind: string, more: object = {}) => tell({}, { kind, ...more }),
  };
  s.say('version', { current: '3.2.0' });
  return s;
}
/** Up to the question about version 3.3.0. */
function asked() {
  const s = splash();
  s.say('check', { result: 'found', version: '3.3.0' });
  s.wait(1600);
  assert.deepEqual(s.picks(), ['UPDATE NOW', 'LATER']);
  assert.deepEqual(s.question(), ['NEW TAPE: v3.3.0', 'YOU HAVE v3.2.0']);
  assert.equal(s.asks(), 1);
  return s;
}

test('up to date: the lines play and the splash ends when the window is ready', () => {
  const s = splash();
  s.say('check', { result: 'none' });
  s.wait(5000);
  assert.deepEqual(s.answers, []);
  s.say('ready');
  s.wait(1500);
  assert.deepEqual(s.answers, ['done']);
});

test('during the download the program can be opened, with the keyboard or the mouse', () => {
  for (const leave of [(s: ReturnType<typeof splash>) => s.key('Enter'), (s: ReturnType<typeof splash>) => s.key('Escape'), (s: ReturnType<typeof splash>) => s.click('OPEN THE PROGRAM, FINISH LATER')]) {
    const s = asked();
    s.click('UPDATE NOW');
    s.say('progress', { percent: 12 });
    assert.deepEqual(s.picks(), ['OPEN THE PROGRAM, FINISH LATER']);
    assert.equal(s.line(), 'REWINDING NEW TAPE v3.3.0... 12%');
    s.wait(60_000); // a download that stands still
    assert.deepEqual(s.picks(), ['OPEN THE PROGRAM, FINISH LATER']);
    leave(s);
    assert.deepEqual(s.answers, ['update', 'background']);
    assert.deepEqual(s.picks(), []);
    // the download goes on without the splash showing it, and the program opens; also when the
    // download came to its end in the same moment
    s.say('progress', { percent: 50 });
    s.say('installing');
    assert.notEqual(s.line(), 'EJECTING... 100%');
    s.say('failed');
    assert.deepEqual(s.picks(), []);
    s.say('ready');
    s.wait(3000);
    assert.deepEqual(s.answers, ['update', 'background', 'done']);
  }
});

test('the key press or double click that picked UPDATE NOW does not leave the download again', () => {
  const s = asked();
  s.key('Enter');
  s.key('Enter', true);
  s.wait(300);
  s.key('Enter');
  s.click('OPEN THE PROGRAM, FINISH LATER');
  s.wait(5000);
  s.key('Enter', true);
  assert.deepEqual(s.answers, ['update']);
});

test('a download that failed can be tried again or left', () => {
  const s = asked();
  s.click('UPDATE NOW');
  s.wait(1000);
  s.say('failed', { why: 'The last download failed: the disk is full.' });
  assert.deepEqual(s.question(), ['TRACKING ERROR', 'THE LAST DOWNLOAD FAILED: THE DISK IS FULL.']);
  assert.deepEqual(s.picks(), ['RETRY', 'LATER']);
  assert.equal(s.asks(), 2);
  s.key('Enter');
  assert.deepEqual(s.answers, ['update', 'retry']);
  assert.deepEqual(s.picks(), ['OPEN THE PROGRAM, FINISH LATER']);
  s.say('failed'); // without a reason
  assert.deepEqual(s.question(), ['TRACKING ERROR', 'THE UPDATE DID NOT DOWNLOAD.']);
  s.key('Escape');
  s.say('ready');
  s.wait(3000);
  assert.deepEqual(s.answers, ['update', 'retry', 'later', 'done']);
});

/** Up to EJECTING. */
function ejecting() {
  const s = asked();
  s.click('UPDATE NOW');
  s.say('progress', { percent: 99 });
  s.wait(1000);
  s.say('installing');
  assert.equal(s.line(), 'EJECTING... 100%');
  assert.deepEqual(s.picks(), []);
  return s;
}

test('once the installer is started there is nothing left to pick', () => {
  const s = ejecting();
  s.key('Escape');
  s.key('Enter');
  assert.deepEqual(s.answers, ['update']);
});

test('a file that is gone when it is to be installed: why, and the same ways on as after a failed download', () => {
  for (const [key, answers] of [['Enter', ['update', 'retry']], ['Escape', ['update', 'later', 'done']]] as const) {
    const s = ejecting();
    s.say('failed', { why: 'The downloaded file is gone, so it was not installed. Often a virus scanner has removed it.' });
    assert.deepEqual(s.question(), ['TRACKING ERROR', 'THE DOWNLOADED FILE IS GONE, SO IT WAS NOT INSTALLED. OFTEN A VIRUS SCANNER HAS REMOVED IT.']);
    assert.equal(s.line(), '');
    assert.deepEqual(s.picks(), ['RETRY', 'LATER']);
    s.key(key);
    s.say('ready');
    s.wait(3000);
    assert.deepEqual(s.answers, answers);
    assert.deepEqual(s.picks(), key === 'Enter' ? ['OPEN THE PROGRAM, FINISH LATER'] : []);
  }
});
