'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  isImageFile,
  sanitizeFileName,
  copyOrReuseImage,
  saveBufferImage,
  formatImageMarkup,
  buildInsertedText,
  parseFilePathsFromText
} = require('../src/imagePaste');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'instant-notes-test-'));
}

test('isImageFile recognizes common and Apple image formats', () => {
  assert.equal(isImageFile('IMG_20261125_135226.jpg'), true);
  assert.equal(isImageFile('/tmp/Photo.HEIC'), true);
  assert.equal(isImageFile('/tmp/chart.webp'), true);
  assert.equal(isImageFile('/tmp/lessonnote.md'), false);
});

test('sanitizeFileName keeps clean names intact and cleans spaces/parens', () => {
  assert.equal(sanitizeFileName('IMG_20261125_135226.jpg', true), 'IMG_20261125_135226.jpg');
  assert.equal(
    sanitizeFileName('Dynamic Black Chinese Calligraphic Signature.png', true),
    'Dynamic_Black_Chinese_Calligraphic_Signature.png'
  );
  assert.equal(sanitizeFileName('diagram (1).PNG', true), 'diagram_1.png');
});

test('copyOrReuseImage copies into md folder, reuses identical files, and avoids collisions', () => {
  const root = makeTempDir();
  try {
    const srcDir = path.join(root, 'downloads');
    const noteDir = path.join(root, 'notes');
    fs.mkdirSync(srcDir);
    fs.mkdirSync(noteDir);

    const mdFile = path.join(noteDir, 'lessonnote.md');
    fs.writeFileSync(mdFile, '# Notes\n');

    const imgA = path.join(srcDir, 'IMG_20261125_135226.jpg');
    fs.writeFileSync(imgA, Buffer.from('jpeg-v1'));

    const r1 = copyOrReuseImage(imgA, mdFile);
    assert.equal(r1.copied, true);
    assert.equal(r1.relativeLink, 'IMG_20261125_135226.jpg');
    assert.equal(fs.existsSync(path.join(noteDir, 'IMG_20261125_135226.jpg')), true);

    const r2 = copyOrReuseImage(imgA, mdFile);
    assert.equal(r2.copied, false);
    assert.equal(r2.fileName, 'IMG_20261125_135226.jpg');

    const otherDir = path.join(root, 'other');
    fs.mkdirSync(otherDir);
    const imgB = path.join(otherDir, 'IMG_20261125_135226.jpg');
    fs.writeFileSync(imgB, Buffer.from('jpeg-v2-different'));

    const r3 = copyOrReuseImage(imgB, mdFile);
    assert.equal(r3.copied, true);
    assert.equal(r3.fileName, 'IMG_20261125_135226_1.jpg');

    const r4 = copyOrReuseImage(path.join(noteDir, 'IMG_20261125_135226.jpg'), mdFile);
    assert.equal(r4.copied, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('copyOrReuseImage supports subfolder setting', () => {
  const root = makeTempDir();
  try {
    const srcImg = path.join(root, 'fig (2).png');
    fs.writeFileSync(srcImg, Buffer.from('png-bytes'));
    const mdFile = path.join(root, 'MEAYIN-思维导图.md');
    fs.writeFileSync(mdFile, '# Root\n');

    const res = copyOrReuseImage(srcImg, mdFile, { subfolder: 'images' });
    assert.equal(res.copied, true);
    assert.equal(res.relativeLink, 'images/fig_2.png');
    assert.equal(fs.existsSync(path.join(root, 'images', 'fig_2.png')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('saveBufferImage saves and deduplicates clipboard images', () => {
  const root = makeTempDir();
  try {
    const mdFile = path.join(root, 'lessonnote.md');
    fs.writeFileSync(mdFile, '');
    const buf = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
    const r1 = saveBufferImage(buf, 'IMG_20261125_234000.png', mdFile);
    assert.equal(r1.copied, true);
    const r2 = saveBufferImage(buf, 'IMG_20261125_234000.png', mdFile);
    assert.equal(r2.copied, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('buildInsertedText produces mindmap-friendly syntax in all contexts', () => {
  const single = [{ stem: 'IMG_20261125_135226', relativeLink: 'IMG_20261125_135226.jpg' }];
  const multi = [
    { stem: 'IMG_1', relativeLink: 'IMG_1.jpg' },
    { stem: 'IMG_2', relativeLink: 'IMG_2.jpg' }
  ];

  assert.equal(
    buildInsertedText({ items: single, lineTextBeforeCursor: '- ', previousNonEmptyLine: '## Section' }),
    '![IMG_20261125_135226](IMG_20261125_135226.jpg)'
  );
  assert.equal(
    buildInsertedText({ items: single, lineTextBeforeCursor: '  ', previousNonEmptyLine: '  - Node' }),
    '- ![IMG_20261125_135226](IMG_20261125_135226.jpg)'
  );
  assert.equal(
    buildInsertedText({ items: multi, lineTextBeforeCursor: '  - ' }),
    '![IMG_1](IMG_1.jpg)\n  - ![IMG_2](IMG_2.jpg)'
  );
  assert.equal(
    buildInsertedText({
      items: single,
      lineTextBeforeCursor: '',
      mdFileName: 'MEAYIN-思维导图.md',
      listItemMode: 'smart'
    }),
    '- ![IMG_20261125_135226](IMG_20261125_135226.jpg)'
  );
  assert.equal(
    formatImageMarkup({
      stem: 'IMG_20261125_135226',
      relativeLink: 'IMG_20261125_135226.jpg',
      insertFormat: 'html',
      imageWidth: '300'
    }),
    '<img src="IMG_20261125_135226.jpg" alt="IMG_20261125_135226" width="300">'
  );
});

test('parseFilePathsFromText resolves file:// URIs and absolute paths', () => {
  const root = makeTempDir();
  try {
    const p1 = path.join(root, 'my photo.jpg');
    fs.writeFileSync(p1, 'x');
    const parsed = parseFilePathsFromText(`file://${encodeURI(p1)}\n/nonexistent/a.jpg`);
    assert.deepEqual(parsed, [p1]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
