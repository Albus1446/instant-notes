// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { execFileSync } = require('child_process');

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.tif',
  '.tiff',
  '.avif',
  '.heic',
  '.heif',
  '.ico'
]);

const HEIC_EXTENSIONS = new Set(['.heic', '.heif']);

function isImageFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  return IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sanitizeFileName(fileName, enabled = true) {
  const parsed = path.parse(fileName);
  const ext = parsed.ext.toLowerCase();
  let stem = parsed.name;
  if (enabled) {
    stem = stem
      .replace(/[\s()[\]<>#?%]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
  }
  if (!stem) stem = 'image';
  return `${stem}${ext}`;
}

function resolveTargetDirectory(mdFilePath, subfolder = '') {
  const mdDir = path.dirname(mdFilePath);
  const trimmed = String(subfolder || '').trim();
  const targetDir = trimmed ? path.resolve(mdDir, trimmed) : mdDir;
  fs.mkdirSync(targetDir, { recursive: true });
  return targetDir;
}

function toRelativePosixPath(mdFilePath, destPath) {
  const mdDir = path.dirname(mdFilePath);
  let rel = path.relative(mdDir, destPath).split(path.sep).join('/');
  if (rel.startsWith('./')) rel = rel.slice(2);
  return rel;
}

function encodeMarkdownLinkPath(relPath) {
  return relPath
    .split('/')
    .map((segment) =>
      encodeURI(segment)
        .replace(/\(/g, '%28')
        .replace(/\)/g, '%29')
        .replace(/#/g, '%23')
    )
    .join('/');
}

function chooseDestinationPath(targetDir, desiredFileName, sourceHash, deduplicate = true) {
  const parsed = path.parse(desiredFileName);
  const stem = parsed.name;
  const ext = parsed.ext;

  for (let idx = 0; idx < 10000; idx++) {
    const candidateName = idx === 0 ? `${stem}${ext}` : `${stem}_${idx}${ext}`;
    const candidatePath = path.join(targetDir, candidateName);
    if (!fs.existsSync(candidatePath)) {
      return { destPath: candidatePath, fileName: candidateName, reused: false };
    }
    if (deduplicate && sourceHash) {
      try {
        if (fs.statSync(candidatePath).isFile() && sha256File(candidatePath) === sourceHash) {
          return { destPath: candidatePath, fileName: candidateName, reused: true };
        }
      } catch {
        // Ignore unreadable candidate and continue
      }
    }
  }
  throw new Error(`无法为 ${desiredFileName} 分配可用文件名`);
}

function convertHeicToJpg(srcPath, { helperPath = null, jpegQuality = 0.92 } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'instant-notes-heic-'));
  const baseName = path.parse(srcPath).name;
  const tmpOut = path.join(tmpDir, `${baseName}.jpg`);
  const cleanup = () => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  };

  if (helperPath && fs.existsSync(helperPath)) {
    try {
      execFileSync(helperPath, [
        '--convert', srcPath,
        '--out', tmpDir,
        '--name', baseName,
        '--quality', String(jpegQuality)
      ], { stdio: 'ignore', timeout: 15000 });
      if (fs.existsSync(tmpOut)) {
        return { outPath: tmpOut, cleanup };
      }
    } catch {
      // Fallback to sips below
    }
  }

  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', srcPath, '--out', tmpOut], {
    stdio: 'ignore',
    timeout: 15000
  });
  return { outPath: tmpOut, cleanup };
}

function copyOrReuseImage(srcPath, mdFilePath, options = {}) {
  const {
    subfolder = '',
    sanitizeFilename = true,
    deduplicate = true,
    convertHeic = true,
    helperPath = null,
    jpegQuality = 0.92
  } = options;

  const resolvedSrc = path.resolve(srcPath);
  if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isFile()) {
    throw new Error(`找不到图片文件: ${srcPath}`);
  }

  const targetDir = resolveTargetDirectory(mdFilePath, subfolder);
  const srcExt = path.extname(resolvedSrc).toLowerCase();

  let actualSrc = resolvedSrc;
  let desiredBaseName = path.basename(resolvedSrc);
  let cleanupFn = null;
  let converted = false;

  if (convertHeic && HEIC_EXTENSIONS.has(srcExt) && process.platform === 'darwin') {
    try {
      const conv = convertHeicToJpg(resolvedSrc, { helperPath, jpegQuality });
      actualSrc = conv.outPath;
      desiredBaseName = `${path.parse(resolvedSrc).name}.jpg`;
      cleanupFn = conv.cleanup;
      converted = true;
    } catch {
      // Fallback to copying original file
    }
  }

  try {
    const cleanName = sanitizeFileName(desiredBaseName, sanitizeFilename);

    // If source is already in targetDir and was not converted, reuse directly
    if (!cleanupFn && path.resolve(path.dirname(resolvedSrc)) === path.resolve(targetDir)) {
      const existingName = path.basename(resolvedSrc);
      return {
        destPath: resolvedSrc,
        fileName: existingName,
        stem: path.parse(existingName).name,
        relativeLink: toRelativePosixPath(mdFilePath, resolvedSrc),
        copied: false,
        converted: false
      };
    }

    const srcHash = deduplicate ? sha256File(actualSrc) : null;
    const { destPath, fileName, reused } = chooseDestinationPath(
      targetDir,
      cleanName,
      srcHash,
      deduplicate
    );

    if (!reused) {
      fs.copyFileSync(actualSrc, destPath);
    }

    return {
      destPath,
      fileName,
      stem: path.parse(fileName).name,
      relativeLink: toRelativePosixPath(mdFilePath, destPath),
      copied: !reused,
      converted
    };
  } finally {
    if (cleanupFn) cleanupFn();
  }
}

function saveBufferImage(buffer, desiredFileName, mdFilePath, options = {}) {
  const {
    subfolder = '',
    sanitizeFilename = true,
    deduplicate = true
  } = options;

  const targetDir = resolveTargetDirectory(mdFilePath, subfolder);
  const cleanName = sanitizeFileName(desiredFileName, sanitizeFilename);
  const hash = deduplicate ? sha256Buffer(buffer) : null;
  const { destPath, fileName, reused } = chooseDestinationPath(
    targetDir,
    cleanName,
    hash,
    deduplicate
  );

  if (!reused) {
    fs.writeFileSync(destPath, buffer);
  }

  return {
    destPath,
    fileName,
    stem: path.parse(fileName).name,
    relativeLink: toRelativePosixPath(mdFilePath, destPath),
    copied: !reused,
    converted: false
  };
}

function formatImageMarkup({ stem, relativeLink, insertFormat = 'markdown', imageWidth = '' }) {
  const encodedLink = encodeMarkdownLinkPath(relativeLink);
  const safeAlt = String(stem || 'image').replace(/[\[\]]/g, '');
  if (insertFormat === 'html') {
    const widthTrimmed = String(imageWidth || '').trim();
    const widthAttr = widthTrimmed ? ` width="${widthTrimmed.replace(/"/g, '')}"` : '';
    const htmlAlt = safeAlt.replace(/"/g, '&quot;');
    return `<img src="${encodedLink}" alt="${htmlAlt}"${widthAttr}>`;
  }
  return `![${safeAlt}](${encodedLink})`;
}

function shouldUseSmartBullet(previousNonEmptyLine = '', mdFileName = '') {
  if (/思维导图|mindmap|markmap/i.test(mdFileName || '')) {
    return true;
  }
  const trimmed = String(previousNonEmptyLine || '').trim();
  if (!trimmed) return false;
  return /^([-*+]\s+|#{1,6}\s+)/.test(trimmed);
}

function buildInsertedText({
  items,
  lineTextBeforeCursor = '',
  previousNonEmptyLine = '',
  mdFileName = '',
  listItemMode = 'smart',
  insertFormat = 'markdown',
  imageWidth = ''
}) {
  if (!items || items.length === 0) return '';

  const markups = items.map((item) =>
    formatImageMarkup({
      stem: item.stem,
      relativeLink: item.relativeLink,
      insertFormat,
      imageWidth
    })
  );

  // Case 1: Current line before cursor is already a list bullet (e.g. "  - ")
  const bulletMatch = lineTextBeforeCursor.match(/^(\s*[-*+]\s+)$/);
  if (bulletMatch) {
    const bulletPrefix = bulletMatch[1];
    return markups.join(`\n${bulletPrefix}`);
  }

  // Case 2: Current line before cursor is blank / whitespace-only
  if (/^\s*$/.test(lineTextBeforeCursor)) {
    const indent = lineTextBeforeCursor;
    const addBullet =
      listItemMode === 'always' ||
      (listItemMode === 'smart' && shouldUseSmartBullet(previousNonEmptyLine, mdFileName));

    if (addBullet) {
      return `- ${markups.join(`\n${indent}- `)}`;
    }
    return markups.join(`\n${indent}`);
  }

  // Case 3: Cursor is after arbitrary text on the line
  const leadingIndent = (lineTextBeforeCursor.match(/^(\s*)/) || ['', ''])[1];
  return markups.join(`\n${leadingIndent}`);
}

function parseFilePathsFromText(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const results = [];
  for (let line of lines) {
    if (
      (line.startsWith('"') && line.endsWith('"')) ||
      (line.startsWith("'") && line.endsWith("'"))
    ) {
      line = line.slice(1, -1);
    }

    let candidatePath = null;
    if (/^file:\/\//i.test(line)) {
      try {
        const parsed = new URL(line);
        candidatePath = decodeURIComponent(parsed.pathname);
        if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(candidatePath)) {
          candidatePath = candidatePath.slice(1);
        }
      } catch {
        continue;
      }
    } else if (path.isAbsolute(line)) {
      candidatePath = line;
    }

    if (candidatePath && isImageFile(candidatePath)) {
      try {
        if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
          results.push(candidatePath);
        }
      } catch {
        // Ignore inaccessible paths
      }
    }
  }
  return results;
}

module.exports = {
  IMAGE_EXTENSIONS,
  isImageFile,
  sha256File,
  sha256Buffer,
  sanitizeFileName,
  resolveTargetDirectory,
  toRelativePosixPath,
  encodeMarkdownLinkPath,
  copyOrReuseImage,
  saveBufferImage,
  formatImageMarkup,
  shouldUseSmartBullet,
  buildInsertedText,
  parseFilePathsFromText
};
