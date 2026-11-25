// @ts-check
'use strict';

const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const {
  isImageFile,
  toRelativePosixPath,
  copyOrReuseImage,
  saveBufferImage,
  buildInsertedText,
  parseFilePathsFromText
} = require('./imagePaste');

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'image/avif': '.avif'
};

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  const appBundle = context.asAbsolutePath(path.join('bin', 'IPhoneCapture.app'));
  const helper = path.join(appBundle, 'Contents', 'MacOS', 'iphone-capture');
  try { fs.chmodSync(helper, 0o755); } catch { /* ignore */ }

  context.subscriptions.push(
    vscode.commands.registerCommand('instantNotes.takePhoto', (uri) => takePhoto(appBundle, 'continuity', uri)),
    vscode.commands.registerCommand('instantNotes.takePhotoInstant', (uri) => takePhoto(appBundle, 'webcam', uri)),
    vscode.commands.registerCommand('instantNotes.convertHeic', (uri, uris) => convertHeic(helper, uri, uris)),
    vscode.commands.registerCommand('instantNotes.smartPaste', () =>
      handlePasteCommand(context, helper, { allowImageWithText: false, fallbackToDefaultPaste: true })
    ),
    vscode.commands.registerCommand('instantNotes.pasteImage', () =>
      handlePasteCommand(context, helper, { allowImageWithText: true, fallbackToDefaultPaste: false })
    )
  );

  // Native Drag & Drop support (Shift+Drag image files into Markdown)
  if (typeof vscode.languages.registerDocumentDropEditProvider === 'function') {
    const dropProvider = {
      /**
       * @param {vscode.TextDocument} document
       * @param {vscode.Position} position
       * @param {vscode.DataTransfer} dataTransfer
       * @param {vscode.CancellationToken} token
       */
      async provideDocumentDropEdits(document, position, dataTransfer, token) {
        if (document.isUntitled || document.uri.scheme !== 'file' || token.isCancellationRequested) {
          return undefined;
        }
        const cfg = getPasteConfig();
        const items = await extractItemsFromDataTransfer(dataTransfer, document, helper, cfg);
        if (!items.length) return undefined;
        const insertText = buildTextForPosition(document, position, items, cfg);
        const dropEdit = new vscode.DocumentDropEdit(insertText);
        dropEdit.title = 'Instant Notes: 复制并插入图片';
        return dropEdit;
      }
    };
    context.subscriptions.push(
      vscode.languages.registerDocumentDropEditProvider(
        { language: 'markdown', scheme: 'file' },
        dropProvider
      )
    );
  }

  // Native Paste-As provider (works cross-platform & via "Paste As...")
  if (
    typeof vscode.languages.registerDocumentPasteEditProvider === 'function' &&
    vscode.DocumentDropOrPasteEditKind
  ) {
    const pasteKind = vscode.DocumentDropOrPasteEditKind.Empty.append('markdown', 'instantNotesImage');
    const pasteProvider = {
      /**
       * @param {vscode.TextDocument} document
       * @param {readonly vscode.Range[]} ranges
       * @param {vscode.DataTransfer} dataTransfer
       * @param {any} _context
       * @param {vscode.CancellationToken} [token]
       */
      async provideDocumentPasteEdits(document, ranges, dataTransfer, _context, token) {
        if (
          document.isUntitled ||
          document.uri.scheme !== 'file' ||
          !ranges.length ||
          (token && token.isCancellationRequested)
        ) {
          return undefined;
        }
        const cfg = getPasteConfig();
        const items = await extractItemsFromDataTransfer(dataTransfer, document, helper, cfg);
        if (!items.length) return undefined;
        const insertText = buildTextForPosition(document, ranges[0].start, items, cfg);
        return [
          new vscode.DocumentPasteEdit(
            insertText,
            'Instant Notes: 复制并插入图片',
            pasteKind
          )
        ];
      }
    };
    context.subscriptions.push(
      vscode.languages.registerDocumentPasteEditProvider(
        { language: 'markdown', scheme: 'file' },
        pasteProvider,
        {
          pasteMimeTypes: ['text/uri-list', 'files', 'image/*'],
          providedPasteEditKinds: [pasteKind]
        }
      )
    );
  }
}

function getPasteConfig() {
  const cfg = vscode.workspace.getConfiguration('instantNotes');
  return {
    subfolder: String(cfg.get('subfolder') || '').trim(),
    fileNamePattern: String(cfg.get('fileNamePattern') || 'IMG_${date}_${time}'),
    jpegQuality: Number(cfg.get('jpegQuality') ?? 0.92),
    listItemMode: String(cfg.get('listItemMode') || 'smart'),
    insertFormat: String(cfg.get('insertFormat') || 'markdown'),
    imageWidth: String(cfg.get('imageWidth') || ''),
    sanitizeFilename: Boolean(cfg.get('sanitizeFilename', true)),
    deduplicate: Boolean(cfg.get('deduplicate', true)),
    convertPastedHeic: Boolean(cfg.get('convertPastedHeic', true))
  };
}

/**
 * Folder to save into: explorer selection (folder or file's folder) → active editor's folder → workspace root.
 * @param {vscode.Uri | undefined} uri
 */
function resolveTargetFolder(uri) {
  if (uri && uri.scheme === 'file') {
    try {
      return fs.statSync(uri.fsPath).isDirectory() ? uri.fsPath : path.dirname(uri.fsPath);
    } catch { /* fall through */ }
  }
  const doc = vscode.window.activeTextEditor?.document;
  if (doc && doc.uri.scheme === 'file') return path.dirname(doc.uri.fsPath);

  // Non-text editors (e.g. image preview) still expose their uri via tabs.
  const tabInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  // @ts-ignore - most tab inputs have a `uri`
  const tabUri = tabInput && tabInput.uri;
  if (tabUri instanceof vscode.Uri && tabUri.scheme === 'file') return path.dirname(tabUri.fsPath);

  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

/**
 * @param {string} pattern
 * @param {vscode.TextDocument} [doc]
 */
function buildBaseName(pattern, doc) {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`;
  const time = `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const activeDoc = doc || vscode.window.activeTextEditor?.document;
  const fileBasename = activeDoc ? path.parse(activeDoc.fileName).name : 'photo';
  const name = pattern
    .replace(/\$\{date\}/g, date)
    .replace(/\$\{time\}/g, time)
    .replace(/\$\{fileBasename\}/g, fileBasename);
  return name.replace(/[\/\\:*?"<>|]/g, '_') || `IMG_${date}_${time}`;
}

/**
 * @param {vscode.TextDocument} document
 * @param {number} lineIndex
 */
function getPreviousNonEmptyLine(document, lineIndex) {
  for (let i = lineIndex - 1; i >= 0; i--) {
    const text = document.lineAt(i).text;
    if (text.trim().length > 0) return text;
  }
  return '';
}

/**
 * @param {vscode.TextDocument} document
 * @param {vscode.Position} position
 * @param {Array<{stem: string, relativeLink: string}>} items
 * @param {ReturnType<typeof getPasteConfig>} cfg
 */
function buildTextForPosition(document, position, items, cfg) {
  const lineTextBeforeCursor = document.lineAt(position.line).text.slice(0, position.character);
  const previousNonEmptyLine = getPreviousNonEmptyLine(document, position.line);
  return buildInsertedText({
    items,
    lineTextBeforeCursor,
    previousNonEmptyLine,
    mdFileName: path.basename(document.uri.fsPath),
    listItemMode: cfg.listItemMode,
    insertFormat: cfg.insertFormat,
    imageWidth: cfg.imageWidth
  });
}

/**
 * Runs the helper and resolves with its JSON result.
 * @param {string} helper @param {string[]} args @param {vscode.CancellationToken} [token]
 * @returns {Promise<any>}
 */
function runHelper(helper, args, token) {
  return new Promise((resolve, reject) => {
    const child = spawn(helper, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    token?.onCancellationRequested(() => child.kill('SIGTERM'));
    child.on('error', reject);
    child.on('close', (code) => {
      const line = out.trim().split('\n').filter(Boolean).pop();
      let result;
      try { result = line ? JSON.parse(line) : undefined; } catch { /* ignore */ }
      if (!result) {
        if (token?.isCancellationRequested || code === 2) return resolve({ ok: false, cancelled: true });
        return reject(new Error(err.trim() || `helper exited with code ${code}`));
      }
      resolve(result);
    });
  });
}

/**
 * Reads macOS pasteboard using the fast native Swift helper (~12ms), with JXA fallback.
 * @param {vscode.ExtensionContext} context
 * @param {string} helper
 * @param {{ allowImageWithText: boolean }} options
 */
function readMacOSClipboard(context, helper, { allowImageWithText }) {
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') {
      resolve({ imageFiles: [], rawImagePath: null, rawImageExt: null, cleanup: () => {} });
      return;
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'instant-notes-clip-'));
    const outBasePath = path.join(tmpDir, 'clip_image');
    const cleanup = () => {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    };

    const parseOutput = (stdout) => {
      const line = String(stdout || '').trim().split('\n').filter(Boolean).pop();
      if (!line) return null;
      try {
        const parsed = JSON.parse(line);
        const allFiles = Array.isArray(parsed.files) ? parsed.files : [];
        const imageFiles = allFiles.filter((f) => {
          try {
            return isImageFile(f) && fs.existsSync(f) && fs.statSync(f).isFile();
          } catch {
            return false;
          }
        });
        const rawImagePath =
          parsed.imageSaved && fs.existsSync(parsed.imageSaved) ? parsed.imageSaved : null;
        const rawImageExt = parsed.imageExt || (rawImagePath ? path.extname(rawImagePath) : null);
        return { imageFiles, rawImagePath, rawImageExt };
      } catch {
        return null;
      }
    };

    const finishWith = (parsed) => {
      if (!parsed) {
        cleanup();
        resolve({ imageFiles: [], rawImagePath: null, rawImageExt: null, cleanup: () => {} });
        return;
      }
      if (!parsed.rawImagePath) cleanup();
      resolve({
        imageFiles: parsed.imageFiles,
        rawImagePath: parsed.rawImagePath,
        rawImageExt: parsed.rawImageExt,
        cleanup: parsed.rawImagePath ? cleanup : () => {}
      });
    };

    const runJxaFallback = () => {
      const jxaScript = context.asAbsolutePath(path.join('scripts', 'clipboard_macos.js'));
      if (!fs.existsSync(jxaScript)) {
        finishWith(null);
        return;
      }
      execFile(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', jxaScript, outBasePath, allowImageWithText ? '1' : '0'],
        { timeout: 5000, maxBuffer: 1024 * 1024 },
        (err, stdout) => {
          if (err) {
            finishWith(null);
            return;
          }
          finishWith(parseOutput(stdout));
        }
      );
    };

    if (fs.existsSync(helper)) {
      const args = ['--clipboard', outBasePath];
      if (allowImageWithText) args.push('--allow-image-with-text');
      execFile(helper, args, { timeout: 3000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        if (!err) {
          const parsed = parseOutput(stdout);
          if (parsed) {
            finishWith(parsed);
            return;
          }
        }
        runJxaFallback();
      });
    } else {
      runJxaFallback();
    }
  });
}

/**
 * @param {string[]} filePaths
 * @param {vscode.TextDocument} document
 * @param {string} helper
 * @param {ReturnType<typeof getPasteConfig>} cfg
 */
function processImageFilePaths(filePaths, document, helper, cfg) {
  const mdFilePath = document.uri.fsPath;
  const items = [];
  for (const srcPath of filePaths) {
    items.push(
      copyOrReuseImage(srcPath, mdFilePath, {
        subfolder: cfg.subfolder,
        sanitizeFilename: cfg.sanitizeFilename,
        deduplicate: cfg.deduplicate,
        convertHeic: cfg.convertPastedHeic,
        helperPath: helper,
        jpegQuality: cfg.jpegQuality
      })
    );
  }
  return items;
}

/**
 * @param {vscode.ExtensionContext} context
 * @param {string} helper
 * @param {{ allowImageWithText: boolean, fallbackToDefaultPaste: boolean }} options
 */
async function handlePasteCommand(context, helper, { allowImageWithText, fallbackToDefaultPaste }) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;

  const document = editor.document;
  if (document.languageId !== 'markdown') {
    if (fallbackToDefaultPaste) {
      await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
    }
    return;
  }

  const cfg = getPasteConfig();
  const clip = await readMacOSClipboard(context, helper, { allowImageWithText });

  try {
    let imageFiles = clip.imageFiles;

    if (
      imageFiles.length === 0 &&
      !clip.rawImagePath &&
      (!fallbackToDefaultPaste || process.platform !== 'darwin')
    ) {
      const clipText = await vscode.env.clipboard.readText();
      imageFiles = parseFilePathsFromText(clipText);
    }

    if (imageFiles.length === 0 && !clip.rawImagePath) {
      if (fallbackToDefaultPaste) {
        await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
      } else {
        vscode.window.showInformationMessage(
          '剪贴板中未检测到图片文件或截图。请先在访达中复制图片文件（⌘C）或截图，再粘贴。'
        );
      }
      return;
    }

    if (document.isUntitled || document.uri.scheme !== 'file') {
      vscode.window.showWarningMessage('请先将当前 Markdown 文件保存到本地文件夹，再粘贴图片。');
      return;
    }

    let items = [];
    if (imageFiles.length > 0) {
      items = processImageFilePaths(imageFiles, document, helper, cfg);
    } else if (clip.rawImagePath) {
      const ext = clip.rawImageExt || '.png';
      const base = buildBaseName(cfg.fileNamePattern, document);
      const buffer = fs.readFileSync(clip.rawImagePath);
      items = [
        saveBufferImage(buffer, `${base}${ext}`, document.uri.fsPath, {
          subfolder: cfg.subfolder,
          sanitizeFilename: cfg.sanitizeFilename,
          deduplicate: cfg.deduplicate
        })
      ];
    }

    if (items.length > 0) {
      const insertText = buildTextForPosition(document, editor.selection.start, items, cfg);
      await editor.edit((editBuilder) => editBuilder.replace(editor.selection, insertText));

      const copiedCount = items.filter((i) => i.copied).length;
      const convertedCount = items.filter((i) => i.converted).length;
      const names = items.map((i) => i.fileName).join(', ');
      const suffix = convertedCount > 0 ? '（HEIC 已转为 JPEG）' : '';
      vscode.window.setStatusBarMessage(
        copiedCount > 0
          ? `Instant Notes：已复制并插入 ${names}${suffix}`
          : `Instant Notes：已插入同目录图片 ${names}`,
        4000
      );
    }
  } catch (err) {
    vscode.window.showErrorMessage(`粘贴图片失败：${err instanceof Error ? err.message : err}`);
  } finally {
    clip.cleanup();
  }
}

/**
 * @param {vscode.DataTransfer} dataTransfer
 * @param {vscode.TextDocument} document
 * @param {string} helper
 * @param {ReturnType<typeof getPasteConfig>} cfg
 */
async function extractItemsFromDataTransfer(dataTransfer, document, helper, cfg) {
  const uriListItem = dataTransfer.get('text/uri-list');
  if (uriListItem) {
    const uriText = await uriListItem.asString();
    const filePaths = parseFilePathsFromText(uriText);
    if (filePaths.length > 0) {
      return processImageFilePaths(filePaths, document, helper, cfg);
    }
  }

  const items = [];
  for (const [mime, dtItem] of dataTransfer) {
    const fileObj = dtItem.asFile();
    if (!fileObj) continue;

    const isMimeImage = mime.startsWith('image/');
    const hasImageName = Boolean(fileObj.name && isImageFile(fileObj.name));
    if (!isMimeImage && !hasImageName) continue;

    if (fileObj.uri && fileObj.uri.scheme === 'file' && isImageFile(fileObj.uri.fsPath)) {
      items.push(
        copyOrReuseImage(fileObj.uri.fsPath, document.uri.fsPath, {
          subfolder: cfg.subfolder,
          sanitizeFilename: cfg.sanitizeFilename,
          deduplicate: cfg.deduplicate,
          convertHeic: cfg.convertPastedHeic,
          helperPath: helper,
          jpegQuality: cfg.jpegQuality
        })
      );
      continue;
    }

    const bytes = await fileObj.data();
    const ext = hasImageName
      ? path.extname(fileObj.name).toLowerCase()
      : MIME_TO_EXT[mime] || '.png';
    const desiredName = hasImageName
      ? fileObj.name
      : `${buildBaseName(cfg.fileNamePattern, document)}${ext}`;
    items.push(
      saveBufferImage(Buffer.from(bytes), desiredName, document.uri.fsPath, {
        subfolder: cfg.subfolder,
        sanitizeFilename: cfg.sanitizeFilename,
        deduplicate: cfg.deduplicate
      })
    );
  }
  return items;
}

/**
 * Launches the helper app through LaunchServices (`open`) so macOS gives it foreground
 * focus — Continuity Camera only lists iPhones for the active app. The result comes back
 * through a temp file because `open` doesn't forward stdout.
 * @param {string} appBundle @param {string[]} args @param {vscode.CancellationToken} token
 * @returns {Promise<any>}
 */
function runHelperApp(appBundle, args, token) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instant-notes-'));
  const resultFile = path.join(dir, 'result.json');
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  return new Promise((resolve, reject) => {
    const child = spawn('open', ['-n', '-W', '-a', appBundle, '--args', ...args, '--result', resultFile], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    let tries = 0;
    const activate = setInterval(() => {
      if (fs.existsSync(resultFile + '.pid') || ++tries > 30) {
        clearInterval(activate);
        spawn('osascript', ['-e', 'tell application id "local.vscode.iphone-capture" to activate'], { stdio: 'ignore' });
      }
    }, 100);
    token.onCancellationRequested(() => {
      try { process.kill(Number(fs.readFileSync(resultFile + '.pid', 'utf8')), 'SIGTERM'); } catch { /* ignore */ }
    });
    child.on('error', (e) => { cleanup(); reject(e); });
    child.on('close', (code) => {
      clearInterval(activate);
      let result;
      try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')); } catch { /* ignore */ }
      cleanup();
      if (result) return resolve(result);
      if (token.isCancellationRequested) return resolve({ ok: false, cancelled: true });
      reject(new Error(err.trim() || `helper exited with code ${code}`));
    });
  });
}

/**
 * @param {string} appBundle @param {'continuity' | 'webcam'} mode @param {vscode.Uri} [uri]
 */
async function takePhoto(appBundle, mode, uri) {
  if (process.platform !== 'darwin') {
    vscode.window.showErrorMessage('Instant Notes 仅支持 macOS（需要连续互通相机）。');
    return;
  }
  const cfg = vscode.workspace.getConfiguration('instantNotes');
  let folder = resolveTargetFolder(uri);
  if (!folder) {
    vscode.window.showErrorMessage('请先打开一个文件或文件夹，以确定照片保存位置。');
    return;
  }
  const sub = String(cfg.get('subfolder') || '').trim();
  if (sub) {
    folder = path.join(folder, sub);
    fs.mkdirSync(folder, { recursive: true });
  }

  // Remember the editor now — focus moves to the helper window while shooting.
  const editor = vscode.window.activeTextEditor;

  const args = [
    '--mode', mode,
    '--out', folder,
    '--name', buildBaseName(String(cfg.get('fileNamePattern') || 'IMG_${date}_${time}')),
    '--quality', String(cfg.get('jpegQuality') ?? 0.92),
    '--timeout', String(cfg.get('timeoutSeconds') ?? 180),
  ];
  if (cfg.get('keepOriginalHeic')) args.push('--keep-original');
  const device = String(cfg.get('deviceName') || '').trim();
  if (device) args.push('--device', device);

  const title = mode === 'webcam' ? '正在用 iPhone 拍照…' : 'iPhone 相机已打开：按快门后点「使用照片」…';

  let result;
  try {
    result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title, cancellable: true },
      (_p, token) => runHelperApp(appBundle, args, token)
    );
  } catch (e) {
    vscode.window.showErrorMessage(`iPhone 拍照失败：${e instanceof Error ? e.message : e}`);
    return;
  }

  if (!result.ok) {
    if (!result.cancelled) vscode.window.showErrorMessage(`iPhone 拍照失败：${result.error}`);
    else if (result.error && result.error !== '用户取消' && result.error !== '用户关闭窗口') {
      vscode.window.showWarningMessage(`iPhone 拍照已取消：${result.error}`);
    }
    return;
  }

  const saved = vscode.Uri.file(result.path);
  if (cfg.get('insertMarkdownLink') && editor && editor.document.languageId === 'markdown') {
    const pasteCfg = getPasteConfig();
    const rel = toRelativePosixPath(editor.document.uri.fsPath, result.path);
    const insertText = buildTextForPosition(
      editor.document,
      editor.selection.start,
      [{ stem: path.parse(result.path).name, relativeLink: rel }],
      pasteCfg
    );
    await editor.edit((b) => b.replace(editor.selection, insertText));
  }

  const note = result.converted ? `（${String(result.originalFormat).toUpperCase()} 已转为 JPEG）` : '';
  const choice = await vscode.window.showInformationMessage(
    `已保存 ${path.basename(result.path)}${note}`,
    '打开',
    '在资源管理器中显示'
  );
  if (choice === '打开') vscode.commands.executeCommand('vscode.open', saved);
  else if (choice === '在资源管理器中显示') vscode.commands.executeCommand('revealInExplorer', saved);
}

/**
 * Converts selected .heic/.heif files in the explorer to JPEG next to the original.
 * @param {string} helper @param {vscode.Uri} uri @param {vscode.Uri[]} [uris]
 */
async function convertHeic(helper, uri, uris) {
  const list = (uris && uris.length ? uris : [uri]).filter((u) => u && /\.(heic|heif)$/i.test(u.fsPath));
  if (!list.length) return;
  const quality = String(vscode.workspace.getConfiguration('instantNotes').get('jpegQuality') ?? 0.92);
  let ok = 0;
  for (const u of list) {
    try {
      const r = await runHelper(helper, ['--convert', u.fsPath, '--quality', quality]);
      if (r.ok) ok++;
      else vscode.window.showErrorMessage(`${path.basename(u.fsPath)} 转换失败：${r.error}`);
    } catch (e) {
      vscode.window.showErrorMessage(`${path.basename(u.fsPath)} 转换失败：${e instanceof Error ? e.message : e}`);
    }
  }
  if (ok) vscode.window.showInformationMessage(`已将 ${ok} 个文件转换为 JPEG。`);
}

function deactivate() {}

module.exports = { activate, deactivate };
