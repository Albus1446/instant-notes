# Instant Notes

一键调起 iPhone 摄像头拍照（连续互通相机），**或直接复制粘贴 / 拖入本地图片与截图**，图片自动保存到**当前编辑文件所在的文件夹**，并在 Markdown 光标处插入适合思维导图（如 Markmap）渲染的相对路径图片链接；HEIC/HEIF 自动转换为 JPEG（保留 EXIF、GPS、方向信息）。

```markdown
- ![IMG_20261125_135226](IMG_20261125_135226.jpg)
```

## 用法

| 方式 | 说明 |
| --- | --- |
| **`⌘V`**（在 Markdown 文件中） | 访达中 `⌘C` 复制的任意图片文件（支持多选）或剪贴板截图，自动复制到当前 `.md` 文件夹并插入图片链接；普通文本自动回退原生粘贴 |
| **`⌘⌥V`** / 编辑器右键 →「粘贴图片到当前文件夹」 | 强制粘贴剪贴板图片或本地图片路径 |
| **按住 `Shift` 拖入图片** | 从访达或资源管理器直接拖进 Markdown，自动复制并插入链接 |
| **`⌘⌥P`** / 编辑器右上角 📷 按钮 | 用 iPhone 拍照（连续互通相机） |
| 资源管理器右键 →「用 iPhone 拍照」 | 保存到右键的那个文件夹 |
| 命令面板 →「用 iPhone 立即拍照（网络摄像头模式）」 | 不碰手机，直接用 iPhone 镜头拍一张 |
| 资源管理器右键 `.heic` →「HEIC 转 JPEG」 | 转换已有文件 |

### 思维导图渲染适配细节
- **原生 Swift 读取剪贴板**：复用 `IPhoneCapture.app` 原生辅助程序读取 macOS `NSPasteboard`（毫秒级响应），直接拿访达复制的真实原图路径，不会贴成模糊图标或纯文件名。
- **智能 `- ` 列表前缀**（`instantNotes.listItemMode: "smart"`）：当前行已有 `- ` 绝不重复添加；在标题/列表下方或思维导图空行插入时自动补 `- `；多图粘贴自动保持缩进对齐。
- **防重复、防覆盖与兼容**：同目录或同内容（SHA-256）图片自动复用；同名不同图自动加 `_1`、`_2`；自动清理文件名中的空格/括号，并将 `.heic`/`.heif` 转为 JPEG。

## 要求

- macOS 14+（iPhone 拍照需要同一 Apple ID、Wi-Fi 和蓝牙开启连续互通相机；网络摄像头模式需 iPhone 锁屏并授予摄像头权限）

## 设置

在 VS Code / Cursor 设置中搜索 `instantNotes`：

- **通用与拍照**：`deviceName`、`jpegQuality`、`keepOriginalHeic`、`fileNamePattern`（`${date}` `${time}` `${fileBasename}`）、`subfolder`、`insertMarkdownLink`、`timeoutSeconds`
- **粘贴与思维导图**：`interceptPaste`、`listItemMode`（`smart`/`always`/`never`）、`insertFormat`（`markdown`/`html`）、`imageWidth`、`sanitizeFilename`、`deduplicate`、`convertPastedHeic`

## 编译与打包

```bash
npm run build-native   # 编译原生 bin/IPhoneCapture.app
npm test               # 运行单元测试
npm run package-local  # 零 npm 依赖本地打包 .vsix（或 npm run package 使用 vsce）
```

## 更新内容

### v0.6.0（2026-11-25）
- **新增 Markdown 智能粘贴图片（`⌘V`）**：在访达中复制单张/多张图片文件或直接截屏后，在 Markdown 光标处按 `⌘V` 自动复制到当前文件夹并插入相对路径图片链接（如 `- ![IMG_20261125_135226](IMG_20261125_135226.jpg)`）；剪贴板为普通文本时自动回退原生粘贴。
- **新增多种图片插入入口**：支持 `⌘⌥V` / 右键菜单强制粘贴图片或本地路径，支持按住 `Shift` 拖入图片以及原生 `Paste As...`。
- **原生 Swift 剪贴板读取**：在 `IPhoneCapture.app` 中新增无界面 `--clipboard` 模式（毫秒级读取 `NSPasteboard`，自动解析访达 `file:///.file/id=...` 文件路径并支持 PNG/JPEG/TIFF 截图），同时保留 JXA 兜底。
- **思维导图渲染适配**：拍照与粘贴统一支持智能 `- ` 列表前缀（`listItemMode: "smart"`，绝不重复添加）、自动清理文件名空格与括号、SHA-256 同图去重、同名防覆盖，以及粘贴 `.heic`/`.heif` 自动转 JPEG。
- **构建与测试完善**：修复 iCloud Drive 目录内 `codesign` 报 `detritus` 的问题，新增零依赖本地 `.vsix` 打包脚本与单元测试。

### v0.5.0
- 首个发布版本：支持 `⌘⌥P` 一键调起 iPhone 连续互通相机拍照、网络摄像头立即拍照、资源管理器右键 HEIC 转 JPEG，以及拍照后自动保存至当前目录并插入 Markdown 图片链接。
